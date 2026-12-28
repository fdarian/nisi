import {
	Duration,
	Effect,
	Equal,
	Hash,
	Option,
	PubSub,
	Queue,
	RcMap,
	Ref,
	Schedule,
	Stream,
} from "effect";
import type {
	PullRequestCheck,
	PullRequestMergeStatus,
	PullRequestOverview,
} from "../models.ts";
import type { Attention, Cadence, PullRequestIdentity } from "./attention.ts";

type Key = PullRequestIdentity & { readonly repoRoot: string };

class WatchKey implements Key, Equal.Equal {
	readonly repoRoot: string;
	readonly owner: string;
	readonly repo: string;
	readonly number: number;

	constructor(input: Key) {
		this.repoRoot = input.repoRoot;
		this.owner = input.owner;
		this.repo = input.repo;
		this.number = input.number;
	}

	[Equal.symbol](that: Equal.Equal): boolean {
		return (
			that instanceof WatchKey &&
			this.owner === that.owner &&
			this.repo === that.repo &&
			this.number === that.number
		);
	}

	[Hash.symbol](): number {
		return Hash.structureKeys(this, ["owner", "repo", "number"]);
	}
}

export const checksInterval = (
	value: ReadonlyArray<PullRequestCheck>,
	current: Attention,
) =>
	value.some(
		(check) => check.status === "running" || check.status === "pending",
	) ||
	(current.watched && current.awaitingNewCi)
		? Duration.seconds(10)
		: current.watched
			? Duration.seconds(60)
			: null;

export const mergeStatusInterval = (
	value: {
		readonly mergeability: Pick<
			PullRequestMergeStatus["mergeability"],
			"state" | "mergeable"
		>;
	} & Partial<Pick<PullRequestMergeStatus, "allowedMethods">>,
	current: Cadence,
) =>
	value.mergeability.state !== "OPEN"
		? null
		: value.mergeability.mergeable === "UNKNOWN"
			? Duration.seconds(2)
			: current.watched && current.eventsQuiet !== true
				? Duration.seconds(10)
				: // A merge landing on GitHub doesn't reach an unwatched PR any other
					// way; without this baseline it keeps offering a merge that already happened.
					Duration.seconds(60);

export const stackInterval = (_value: unknown, current: Attention) =>
	current.watched ? Duration.seconds(60) : null;

export const overviewInterval = (
	value: PullRequestOverview,
	current: Attention,
) =>
	value.commits.some(
		(commit) =>
			commit.checks?.some(
				(check) => check.status === "running" || check.status === "pending",
			) === true,
	)
		? Duration.seconds(10)
		: current.watched
			? Duration.seconds(60)
			: null;

const identity = (key: PullRequestIdentity) =>
	`${key.owner}/${key.repo}#${key.number}`;

const retrySchedule = Schedule.exponential("1 second").pipe(
	Schedule.modifyDelay((metadata) =>
		Effect.succeed(Duration.min(metadata.duration, Duration.minutes(5))),
	),
);

const isTransient = (error: {
	readonly _tag: string;
	readonly reason?: string;
}) =>
	error._tag === "GhRateLimited" ||
	((error._tag === "GitHubUnreachable" ||
		error._tag === "PullRequestNotFound") &&
		error.reason !== undefined &&
		/connection refused|could not resolve host|no such host|dial tcp|timeout|TLS handshake|network is unreachable|connection reset|error connecting to|HTTP 50[0234]/i.test(
			error.reason,
		));

/**
 * An `urgent` kick follows something the user did, so it replaces a read already
 * running or backing off. Any other kick waits for that read and then runs one more.
 */
export type Kick = { readonly pr: string; readonly urgent: boolean };

export const makeWatch = <A, E extends { readonly _tag: string }>(
	attention: {
		readonly changes: (pr: PullRequestIdentity) => Stream.Stream<Cadence>;
	},
	kicks: PubSub.PubSub<Kick>,
	read: (key: Key) => Effect.Effect<A, E>,
	interval: (value: A, attention: Cadence) => Duration.Input | null,
) =>
	RcMap.make({
		idleTimeToLive: "10 seconds",
		lookup: (key: WatchKey) =>
			Stream.share(
				Stream.unwrap(
					Effect.gen(function* () {
						const latest = yield* Ref.make<Cadence | undefined>(undefined);
						const requested = yield* Ref.make(false);
						const wake = yield* Queue.sliding<void>(1);
						const urgent = yield* Queue.sliding<void>(1);
						const request = (isUrgent: boolean) =>
							Effect.gen(function* () {
								yield* Ref.set(requested, true);
								if (isUrgent) yield* Queue.offer(urgent, undefined);
								yield* Queue.offer(wake, undefined);
							});
						const followAttention = Stream.runForEach(
							attention.changes(key),
							(value) =>
								Effect.gen(function* () {
									const previous = yield* Ref.getAndSet(latest, value);
									if (
										previous === undefined ||
										(!previous.watched && value.watched) ||
										(!previous.awaitingNewCi && value.awaitingNewCi)
									)
										return yield* request(true);
									yield* Queue.offer(wake, undefined);
								}),
						);
						const followKicks = Stream.fromPubSub(kicks).pipe(
							Stream.filter((value) => value.pr === identity(key)),
							Stream.runForEach((value) => request(value.urgent)),
						);
						yield* Effect.forkScoped(followKicks);
						yield* Effect.forkScoped(followAttention);

						const waitUntilDue = (
							previous: Option.Option<A>,
						): Effect.Effect<void> =>
							Effect.gen(function* () {
								const current = yield* Ref.get(latest);
								if (current === undefined) {
									yield* Queue.take(wake);
									return yield* waitUntilDue(previous);
								}
								if (Option.isNone(previous) || (yield* Ref.get(requested)))
									return;
								const delay = interval(previous.value, current);
								const elapsed = yield* Effect.raceFirst(
									delay === null
										? Effect.never
										: Effect.sleep(delay).pipe(Effect.as(true)),
									Queue.take(wake).pipe(Effect.as(false)),
								);
								if (!elapsed) yield* waitUntilDue(previous);
							});
						const readLatest: Effect.Effect<A, E> = Effect.gen(function* () {
							// Cleared before reading, so whatever arrives during the read asks for another.
							yield* Queue.clear(urgent);
							yield* Ref.set(requested, false);
							const value = yield* Effect.raceFirst(
								read(key).pipe(
									Effect.retry({ schedule: retrySchedule, while: isTransient }),
									Effect.map(Option.some),
								),
								Queue.take(urgent).pipe(Effect.as(Option.none<A>())),
							);
							return Option.isSome(value) ? value.value : yield* readLatest;
						});
						return Stream.unfold(Option.none<A>(), (previous) =>
							waitUntilDue(previous).pipe(
								Effect.andThen(readLatest),
								Effect.map((value) => [value, Option.some(value)] as const),
							),
						);
					}),
				).pipe(
					Stream.changesWith((current, previous) =>
						Equal.equals(current, previous),
					),
				),
				{ capacity: 16, strategy: "sliding", replay: 1 },
			),
	});

/** Refreshes a PR's watches after something the user did to it. */
export const kick = (kicks: PubSub.PubSub<Kick>, input: PullRequestIdentity) =>
	PubSub.publish(kicks, { pr: identity(input), urgent: true });

/** Refreshes a PR's watches after GitHub reported a change, without disturbing a read in progress. */
export const kickFromEvent = (
	kicks: PubSub.PubSub<Kick>,
	input: PullRequestIdentity,
) => PubSub.publish(kicks, { pr: identity(input), urgent: false });

export const watchFromMap = <A, E>(
	map: RcMap.RcMap<WatchKey, Stream.Stream<A, E>>,
	input: Key,
) => Stream.scoped(Stream.unwrap(RcMap.get(map, new WatchKey(input))));
