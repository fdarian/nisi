import { homedir } from "node:os";
import {
	Config,
	Duration,
	Effect,
	type PubSub,
	Ref,
	Stream,
	SubscriptionRef,
} from "effect";
import type { GitCommandError } from "../../errors.ts";
import { ghStream, type StreamedOutput } from "../../exec.ts";
import type {
	Cadence,
	PullRequestAttention,
	PullRequestIdentity,
} from "./attention.ts";
import { type Kick, kickFromEvent } from "./watch.ts";

const EVENT_TYPES = [
	"com.github.pull_request.review.submitted.v1",
	"com.github.pull_request.comment.created.v1",
	"com.github.pull_request.state.changed.v1",
	"com.github.pull_request.head.changed.v1",
	"com.github.pull_request.merge_conflict.v1",
	"com.github.pull_request.check_suite.status.changed.v1",
];

/** Each listened-to PR holds one of the account's limited subscriptions for 24 hours, so skimming past a PR must not take one. */
const SETTLE_DELAY = Duration.seconds(5);
const RETRY_BASE = Duration.seconds(30);
const RETRY_MAX = Duration.hours(1);

/** GitHub settles mergeability a moment after the event, without sending another. */
const ACTIVE_PERIOD = Duration.seconds(30);

export const listenToPullRequest = (pr: PullRequestIdentity) =>
	Stream.unwrap(
		Effect.gen(function* () {
			// Reads name only owner/repo, so gh resolves them against GH_HOST. Events
			// exist on github.com alone, where that name is someone else's repository.
			const host = yield* Config.String("GH_HOST").pipe(
				Config.withDefault("github.com"),
				Effect.orDie,
			);
			if (host !== "github.com") return Stream.never;
			return ghStream(homedir(), [
				"event",
				"listen",
				"--resource",
				`https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`,
				"--event",
				EVENT_TYPES.join(","),
				"--follow",
				// Bounds how long a listener orphaned by a killed sidecar survives.
				"--timeout",
				"30m",
			]);
		}),
	);

type Signal = "attached" | "event" | "detached";

/** Reads gh's output: events are JSON on stdout, connection status is prose on stderr. */
const toSignal = (line: string): Signal | undefined => {
	if (line.startsWith("{")) return "event";
	if (line.startsWith("Listening for events")) return "attached";
	if (/reconnecting|retrying|creating it again/i.test(line)) return "detached";
	return undefined;
};

const retryDelay = (failures: number) =>
	Duration.min(Duration.times(RETRY_BASE, 2 ** failures), RETRY_MAX);

/**
 * Wraps `attention` so that consuming a PR's changes also listens to its GitHub
 * events while it is watched, kicking its watches on every event. `eventsQuiet`
 * is only ever a reason to poll less: `gh event` is a preview that may be
 * missing, disabled for the account, or drop events, so polling never stops.
 */
export const withPullRequestEvents = (
	attention: PullRequestAttention["Service"],
	kicks: PubSub.PubSub<Kick>,
	listen: (
		pr: PullRequestIdentity,
	) => Stream.Stream<StreamedOutput, GitCommandError>,
) => {
	/** Runs one listener to its end; succeeds with whether it ever attached. */
	const listenOnce = (
		pr: PullRequestIdentity,
		quiet: SubscriptionRef.SubscriptionRef<boolean>,
	) =>
		Effect.gen(function* () {
			const attached = yield* Ref.make(false);
			// Not inferred from the last signal: stdout and stderr merge unordered, so an
			// event can surface after the notice that the stream dropped.
			const connected = yield* Ref.make(false);
			const lastLine = yield* Ref.make("");
			const signals = listen(pr).pipe(
				Stream.tap((output) =>
					output.type === "line"
						? Ref.set(lastLine, output.text)
						: Ref.get(lastLine).pipe(
								Effect.flatMap((line) =>
									Effect.logInfo("GitHub event listener exited", {
										owner: pr.owner,
										repo: pr.repo,
										number: pr.number,
										exitCode: output.exitCode,
										lastLine: line,
									}),
								),
							),
				),
				Stream.map((output) =>
					output.type === "line" ? toSignal(output.text) : "detached",
				),
				Stream.filter((signal) => signal !== undefined),
				Stream.tap((signal) =>
					Effect.gen(function* () {
						if (signal === "event") return;
						yield* Ref.set(connected, signal === "attached");
						if (signal === "attached") yield* Ref.set(attached, true);
					}),
				),
			);
			yield* signals.pipe(
				// One push or CI run arrives as a burst of events.
				Stream.groupedWithin(1000, "1 second"),
				Stream.filter((burst) => burst.length > 0),
				Stream.switchMap((burst) =>
					Stream.fromEffectDrain(
						Effect.gen(function* () {
							yield* SubscriptionRef.set(quiet, false);
							// Events missed before an attach are never replayed, so attaching calls for a read too.
							if (burst.some((signal) => signal !== "detached"))
								yield* kickFromEvent(kicks, pr);
							if (!(yield* Ref.get(connected))) return;
							yield* Effect.sleep(ACTIVE_PERIOD);
							yield* SubscriptionRef.set(quiet, true);
						}),
					),
				),
				Stream.runDrain,
				Effect.catchTag("GitCommandError", (error) =>
					Effect.logWarning("GitHub event listener failed", {
						owner: pr.owner,
						repo: pr.repo,
						number: pr.number,
						error,
					}),
				),
				Effect.ensuring(SubscriptionRef.set(quiet, false)),
			);
			return yield* Ref.get(attached);
		});

	const listenForever = (
		pr: PullRequestIdentity,
		quiet: SubscriptionRef.SubscriptionRef<boolean>,
		failures: number,
	): Effect.Effect<never> =>
		listenOnce(pr, quiet).pipe(
			Effect.flatMap((attached) => {
				const nextFailures = attached ? 0 : failures + 1;
				return Effect.sleep(retryDelay(nextFailures)).pipe(
					Effect.andThen(
						Effect.suspend(() => listenForever(pr, quiet, nextFailures)),
					),
				);
			}),
		);

	const changes = (pr: PullRequestIdentity): Stream.Stream<Cadence> =>
		Stream.unwrap(
			Effect.gen(function* () {
				const quiet = yield* SubscriptionRef.make(false);
				yield* attention.changes(pr).pipe(
					Stream.map((current) => current.watched),
					Stream.changes,
					Stream.switchMap((watched) =>
						watched
							? Stream.fromEffectDrain(
									Effect.sleep(SETTLE_DELAY).pipe(
										Effect.andThen(listenForever(pr, quiet, 0)),
									),
								)
							: Stream.empty,
					),
					Stream.runDrain,
					Effect.forkScoped,
				);
				return Stream.zipLatestWith(
					attention.changes(pr),
					SubscriptionRef.changes(quiet).pipe(Stream.changes),
					(current, eventsQuiet): Cadence => ({ ...current, eventsQuiet }),
				);
			}),
		);
	return { changes };
};
