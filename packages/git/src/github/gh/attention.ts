import { Context, type Stream } from "effect";

export type PullRequestIdentity = {
	readonly owner: string;
	readonly repo: string;
	readonly number: number;
};

export type Attention = {
	readonly watched: boolean;
	readonly awaitingNewCi: boolean;
};

/**
 * `eventsQuiet`: GitHub events are being received and none arrived recently, so
 * a watch may poll less.
 */
export type Cadence = Attention & { readonly eventsQuiet?: boolean };

export class PullRequestAttention extends Context.Service<
	PullRequestAttention,
	{ readonly changes: (pr: PullRequestIdentity) => Stream.Stream<Attention> }
>()("git/github/gh/attention") {}
