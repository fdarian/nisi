import { homedir } from "node:os";
import {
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
import { kick } from "./watch.ts";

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

// `--timeout` bounds how long a listener orphaned by a crashed sidecar survives.
export const listenToPullRequest = (pr: PullRequestIdentity) =>
	ghStream(homedir(), [
		"event",
		"listen",
		"--resource",
		`https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`,
		"--event",
		EVENT_TYPES.join(","),
		"--follow",
		"--timeout",
		"6h",
	]);

const isAttached = (line: string) => line.startsWith("Listening for events");
const isEvent = (line: string) => line.startsWith("{");

const retryDelay = (failures: number) =>
	Duration.min(Duration.times(RETRY_BASE, 2 ** failures), RETRY_MAX);

/**
 * Wraps `attention` so that consuming a PR's changes also listens to its GitHub
 * events while it is watched, kicking its watches on every event. `eventsLive`
 * is only ever a reason to poll less: `gh event` is a preview that may be
 * missing, disabled for the account, or drop events, so polling never stops.
 */
export const withPullRequestEvents = (
	attention: PullRequestAttention["Service"],
	kicks: PubSub.PubSub<string>,
	listen: (
		pr: PullRequestIdentity,
	) => Stream.Stream<StreamedOutput, GitCommandError>,
) => {
	/** Runs one listener to its end; succeeds with whether it ever attached. */
	const listenOnce = (
		pr: PullRequestIdentity,
		live: SubscriptionRef.SubscriptionRef<boolean>,
	) =>
		Effect.gen(function* () {
			const attached = yield* Ref.make(false);
			const lastLine = yield* Ref.make("");
			yield* listen(pr).pipe(
				Stream.filterEffect((output) =>
					Effect.gen(function* () {
						if (output.type === "exit") {
							yield* Effect.logInfo("GitHub event listener exited", {
								pr,
								exitCode: output.exitCode,
								lastLine: yield* Ref.get(lastLine),
							});
							return false;
						}
						yield* Ref.set(lastLine, output.text);
						// Events before an attach are never replayed, so attaching calls for a read too.
						if (isAttached(output.text)) {
							yield* Ref.set(attached, true);
							yield* SubscriptionRef.set(live, true);
							return true;
						}
						return isEvent(output.text);
					}),
				),
				// One push or CI run arrives as a burst of events.
				Stream.debounce("1 second"),
				Stream.runForEach(() => kick(kicks, pr)),
				Effect.catchTag("GitCommandError", (error) =>
					Effect.logWarning("GitHub event listener failed", { pr, error }),
				),
				Effect.ensuring(SubscriptionRef.set(live, false)),
			);
			return yield* Ref.get(attached);
		});

	const listenForever = (
		pr: PullRequestIdentity,
		live: SubscriptionRef.SubscriptionRef<boolean>,
		failures: number,
	): Effect.Effect<never> =>
		listenOnce(pr, live).pipe(
			Effect.flatMap((attached) => {
				const nextFailures = attached ? 0 : failures + 1;
				return Effect.sleep(retryDelay(nextFailures)).pipe(
					Effect.andThen(
						Effect.suspend(() => listenForever(pr, live, nextFailures)),
					),
				);
			}),
		);

	const changes = (pr: PullRequestIdentity): Stream.Stream<Cadence> =>
		Stream.unwrap(
			Effect.gen(function* () {
				const live = yield* SubscriptionRef.make(false);
				yield* attention.changes(pr).pipe(
					Stream.map((current) => current.watched),
					Stream.changes,
					Stream.switchMap((watched) =>
						watched
							? Stream.fromEffectDrain(
									Effect.sleep(SETTLE_DELAY).pipe(
										Effect.andThen(listenForever(pr, live, 0)),
									),
								)
							: Stream.empty,
					),
					Stream.runDrain,
					Effect.forkScoped,
				);
				return Stream.zipLatestWith(
					attention.changes(pr),
					SubscriptionRef.changes(live).pipe(Stream.changes),
					(current, eventsLive): Cadence => ({ ...current, eventsLive }),
				);
			}),
		);
	return { changes };
};
