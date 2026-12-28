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
import type { StreamedOutput } from "../src/exec.ts";
import type { Cadence } from "../src/github/gh/attention.ts";
import { withPullRequestEvents } from "../src/github/gh/events.ts";
import {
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
	const kicks = yield* PubSub.unbounded<string>();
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

			yield* PubSub.publish(h.output, attachedLine);
			yield* advance("1 second");
			yield* advance("1 millis");
			const attachedReads = yield* Ref.get(reads);
			expect(attachedReads).toBeGreaterThan(1);
			yield* advance("50 seconds");
			expect(yield* Ref.get(reads)).toBe(attachedReads);

			yield* PubSub.publish(h.output, line('{"id":"1"}'));
			yield* PubSub.publish(h.output, line('{"id":"2"}'));
			yield* advance("1 second");
			yield* advance("1 millis");
			expect(yield* Ref.get(reads)).toBe(attachedReads + 1);

			// Without events the fallback poll still runs.
			yield* advance("60 seconds");
			expect(yield* Ref.get(reads)).toBe(attachedReads + 2);

			// Losing the listener restores the 10-second poll.
			yield* PubSub.publish(h.output, { type: "exit", exitCode: 1 });
			yield* advance("10 seconds");
			expect(yield* Ref.get(reads)).toBe(attachedReads + 3);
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
			yield* settle;
			expect(seen.at(-1)?.eventsLive).toBe(true);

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
			expect(seen.at(-1)?.eventsLive).toBe(false);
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
