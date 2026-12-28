import { expect, test } from "bun:test";
import {
	type Duration,
	Effect,
	PubSub,
	Ref,
	type Scope,
	Stream,
	SubscriptionRef,
} from "effect";
import { TestClock } from "effect/testing";
import { GhRateLimited } from "../src/errors.ts";
import type { StreamedOutput } from "../src/exec.ts";
import type { Cadence } from "../src/github/gh/attention.ts";
import { withPullRequestEvents } from "../src/github/gh/events.ts";
import {
	type Kick,
	kick,
	kickFromEvent,
	makeWatch,
	mergeStatusInterval,
	watchFromMap,
} from "../src/github/gh/watch.ts";

const pr = { repoRoot: "/repo", owner: "acme", repo: "widgets", number: 42 };
const line = (text: string): StreamedOutput => ({ type: "line", text });
const attachedLine = line("Listening for events.");
const settle = Effect.forEach(
	Array.from({ length: 50 }),
	() => Effect.yieldNow,
);
const advance = (duration: Duration.Input) =>
	settle.pipe(
		Effect.andThen(TestClock.adjust(duration)),
		Effect.andThen(settle),
	);

const harness = Effect.gen(function* () {
	const attention = yield* SubscriptionRef.make({
		watched: true,
		awaitingNewCi: false,
	});
	const kicks = yield* PubSub.unbounded<Kick>();
	const output = yield* PubSub.unbounded<StreamedOutput>();
	const listeners = yield* Ref.make(0);
	const running = yield* Ref.make(0);
	const source = withPullRequestEvents(
		{ changes: () => SubscriptionRef.changes(attention) },
		kicks,
		() =>
			Stream.unwrap(
				Effect.acquireRelease(
					Ref.update(listeners, (count) => count + 1).pipe(
						Effect.andThen(Ref.update(running, (count) => count + 1)),
					),
					() => Ref.update(running, (count) => count - 1),
				).pipe(
					Effect.as(
						Stream.fromPubSub(output).pipe(
							Stream.takeUntil((item) => item.type === "exit"),
						),
					),
				),
			),
	);
	return { attention, kicks, output, listeners, running, source };
});

const run = <E>(
	program: Effect.Effect<void, E, TestClock.TestClock | Scope.Scope>,
) =>
	Effect.runPromise(
		Effect.scoped(program).pipe(Effect.provide(TestClock.layer())),
	);

test("live events relax the merge-status poll and trigger reads", () =>
	run(
		Effect.gen(function* () {
			const h = yield* harness;
			const reads = yield* Ref.make(0);
			const map = yield* makeWatch(
				h.source,
				h.kicks,
				() => Ref.updateAndGet(reads, (count) => count + 1),
				(_value, current) =>
					mergeStatusInterval(
						{ mergeability: { state: "OPEN", mergeable: "MERGEABLE" } },
						current,
					),
			);
			yield* Stream.runDrain(watchFromMap(map, pr)).pipe(Effect.forkScoped);
			yield* advance("5 seconds");
			expect(yield* Ref.get(reads)).toBe(1);
			expect(yield* Ref.get(h.running)).toBe(1);

			const count = Ref.get(reads);
			yield* PubSub.publish(h.output, attachedLine);
			yield* advance("1 second");
			expect(yield* count).toBe(2);

			// GitHub is still settling: the original cadence holds for 30 seconds.
			yield* advance("10 seconds");
			expect(yield* count).toBe(3);
			yield* advance("10 seconds");
			expect(yield* count).toBe(4);
			yield* advance("10 seconds");
			const settled = yield* count;
			yield* advance("59 seconds");
			expect(yield* count).toBe(settled);
			yield* advance("1 second");
			expect(yield* count).toBe(settled + 1);

			yield* PubSub.publish(h.output, line('{"id":"1"}'));
			yield* PubSub.publish(h.output, line('{"id":"2"}'));
			yield* advance("1 second");
			expect(yield* count).toBe(settled + 2);
			yield* advance("30 seconds");

			// gh reconnects inside the same process, and events in the gap are lost.
			const beforeDrop = yield* count;
			yield* PubSub.publish(
				h.output,
				line("Event stream failed, reconnecting: EOF"),
			);
			yield* advance("1 second");
			yield* advance("10 seconds");
			yield* advance("10 seconds");
			yield* advance("10 seconds");
			yield* advance("10 seconds");
			expect(yield* count).toBe(beforeDrop + 4);
			expect(yield* Ref.get(h.listeners)).toBe(1);
		}),
	));

test("an event waits for the read in progress, a user action replaces it", () =>
	run(
		Effect.gen(function* () {
			const kicks = yield* PubSub.unbounded<Kick>();
			const started = yield* Ref.make(0);
			const finished = yield* Ref.make(0);
			const map = yield* makeWatch(
				{ changes: () => Stream.make({ watched: true, awaitingNewCi: false }) },
				kicks,
				() =>
					Ref.update(started, (count) => count + 1).pipe(
						Effect.andThen(Effect.sleep("3 seconds")),
						Effect.andThen(Ref.updateAndGet(finished, (count) => count + 1)),
					),
				() => null,
			);
			yield* Stream.runDrain(watchFromMap(map, pr)).pipe(Effect.forkScoped);
			yield* advance("1 second");
			yield* kickFromEvent(kicks, pr);
			yield* advance("1 second");
			yield* kickFromEvent(kicks, pr);
			yield* advance("1 second");
			expect(yield* Ref.get(finished)).toBe(1);
			expect(yield* Ref.get(started)).toBe(2);

			yield* kick(kicks, pr);
			yield* settle;
			expect(yield* Ref.get(started)).toBe(3);
			yield* advance("3 seconds");
			expect(yield* Ref.get(finished)).toBe(2);
			yield* advance("1 minute");
			expect(yield* Ref.get(started)).toBe(3);
		}),
	));

test("an event does not cut a rate-limit backoff short", () =>
	run(
		Effect.gen(function* () {
			const kicks = yield* PubSub.unbounded<Kick>();
			const attempts = yield* Ref.make(0);
			const map = yield* makeWatch(
				{ changes: () => Stream.make({ watched: true, awaitingNewCi: false }) },
				kicks,
				() =>
					Ref.update(attempts, (count) => count + 1).pipe(
						Effect.andThen(new GhRateLimited({ reason: "rate limit" })),
					),
				() => null,
			);
			yield* Stream.runDrain(watchFromMap(map, pr)).pipe(Effect.forkScoped);
			yield* advance("1 second");
			expect(yield* Ref.get(attempts)).toBe(2);
			yield* kickFromEvent(kicks, pr);
			yield* advance("1 second");
			expect(yield* Ref.get(attempts)).toBe(2);
			yield* advance("1 second");
			expect(yield* Ref.get(attempts)).toBe(3);
		}),
	));

for (const notice of [
	"Event stream failed, reconnecting: EOF",
	"Subscription expired, creating it again.",
])
	test(`an event surfacing after "${notice}" does not relax polling`, () =>
		run(
			Effect.gen(function* () {
				const h = yield* harness;
				const seen: Cadence[] = [];
				yield* Stream.runForEach(h.source.changes(pr), (value) =>
					Effect.sync(() => seen.push(value)),
				).pipe(Effect.forkScoped);
				yield* advance("5 seconds");
				yield* PubSub.publish(h.output, attachedLine);
				yield* advance("1 second");
				yield* advance("30 seconds");
				expect(seen.at(-1)?.eventsQuiet).toBe(true);
				yield* PubSub.publish(h.output, line(notice));
				yield* PubSub.publish(h.output, line('{"id":"1"}'));
				yield* advance("1 second");
				yield* advance("1 minute");
				expect(seen.at(-1)?.eventsQuiet).toBe(false);
				yield* PubSub.publish(h.output, attachedLine);
				yield* advance("1 second");
				yield* advance("30 seconds");
				expect(seen.at(-1)?.eventsQuiet).toBe(true);
			}),
		));

test("listens only while the pull request stays watched", () =>
	run(
		Effect.gen(function* () {
			const h = yield* harness;
			const seen: Cadence[] = [];
			yield* Stream.runForEach(h.source.changes(pr), (value) =>
				Effect.sync(() => seen.push(value)),
			).pipe(Effect.forkScoped);
			yield* advance("4 seconds");
			yield* SubscriptionRef.set(h.attention, {
				watched: false,
				awaitingNewCi: false,
			});
			yield* advance("1 minute");
			expect(yield* Ref.get(h.listeners)).toBe(0);

			yield* SubscriptionRef.set(h.attention, {
				watched: true,
				awaitingNewCi: false,
			});
			yield* advance("5 seconds");
			yield* PubSub.publish(h.output, attachedLine);
			yield* advance("1 second");
			yield* advance("30 seconds");
			expect(seen.at(-1)?.eventsQuiet).toBe(true);

			yield* SubscriptionRef.set(h.attention, {
				watched: true,
				awaitingNewCi: true,
			});
			yield* settle;
			expect(yield* Ref.get(h.listeners)).toBe(1);

			yield* SubscriptionRef.set(h.attention, {
				watched: false,
				awaitingNewCi: false,
			});
			yield* settle;
			expect(yield* Ref.get(h.running)).toBe(0);
			expect(seen.at(-1)?.eventsQuiet).toBe(false);
		}),
	));

test("backs off when gh cannot listen", () =>
	run(
		Effect.gen(function* () {
			const h = yield* harness;
			yield* Stream.runDrain(h.source.changes(pr)).pipe(Effect.forkScoped);
			yield* advance("5 seconds");
			const fail = Effect.gen(function* () {
				yield* PubSub.publish(h.output, line("unknown command"));
				yield* PubSub.publish(h.output, { type: "exit", exitCode: 1 });
			});
			yield* fail;
			yield* advance("59 seconds");
			expect(yield* Ref.get(h.listeners)).toBe(1);
			yield* advance("1 second");
			expect(yield* Ref.get(h.listeners)).toBe(2);
			yield* fail;
			yield* advance("119 seconds");
			expect(yield* Ref.get(h.listeners)).toBe(2);
			yield* advance("1 second");
			expect(yield* Ref.get(h.listeners)).toBe(3);
		}),
	));
