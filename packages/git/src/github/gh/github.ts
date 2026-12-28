import { Effect, Layer, PubSub, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { GitHub } from "../github.ts";
import {
	getActionsJob,
	getActionsJobLogs,
	rerunActionsJob,
} from "./actions-jobs.ts";
import { PullRequestAttention } from "./attention.ts";
import {
	approveWorkflowRuns,
	fetchPullRequestChecks,
	fetchPullRequestChecksSnapshot,
} from "./checks.ts";
import { listenToPullRequest, withPullRequestEvents } from "./events.ts";
import {
	fetchPullRequestMergeability,
	fetchRepoMergeMethods,
	markPullRequestReady,
	mergePullRequest,
	mergeStackPullRequest,
} from "./merge.ts";
import { listOpenPullRequests } from "./open-pull-requests.ts";
import { fetchPullRequestOverview } from "./overview.ts";
import {
	fetchPullRequestState,
	fetchPullRequestStates,
	fetchPullRequestsContainingCommit,
	pullRequest,
	pullRequestByNumber,
	repository,
	repositoryByName,
	searchPullRequests,
} from "./pull-request.ts";
import { searchRepositories } from "./repository-search.ts";
import { createPullRequestStack, fetchPullRequestStack } from "./stack.ts";
import { fetchPullRequestStackSuggestion } from "./stack-suggestion.ts";
import {
	checksInterval,
	type Kick,
	kick,
	makeWatch,
	mergeStatusInterval,
	overviewInterval,
	stackInterval,
	watchFromMap,
} from "./watch.ts";

export const GhGitHub = {
	layer: Layer.effect(
		GitHub,
		Effect.gen(function* () {
			const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
			const attention = yield* PullRequestAttention;
			const kicks = yield* PubSub.unbounded<Kick>();
			const provide = <A, E>(
				effect: Effect.Effect<A, E, ChildProcessSpawner.ChildProcessSpawner>,
			) =>
				Effect.provideService(
					effect,
					ChildProcessSpawner.ChildProcessSpawner,
					spawner,
				);
			const checks = yield* makeWatch(
				attention,
				kicks,
				(input) => provide(fetchPullRequestChecks(input)),
				checksInterval,
			);
			// Only this watch runs the listener: every open PR has one, and the
			// kicks it publishes reach the PR's other watches too.
			const mergeStatus = yield* makeWatch(
				withPullRequestEvents(attention, kicks, (pr) =>
					listenToPullRequest(pr).pipe(
						Stream.provideService(
							ChildProcessSpawner.ChildProcessSpawner,
							spawner,
						),
					),
				),
				kicks,
				(input) =>
					Effect.all(
						[
							provide(
								fetchPullRequestMergeability(
									input.repoRoot,
									input.owner,
									input.repo,
									input.number,
								),
							),
							provide(
								fetchRepoMergeMethods(input.repoRoot, input.owner, input.repo),
							),
						],
						{ concurrency: "unbounded" },
					).pipe(
						Effect.map((results) => ({
							mergeability: results[0],
							allowedMethods: results[1],
						})),
					),
				mergeStatusInterval,
			);
			const stack = yield* makeWatch(
				attention,
				kicks,
				(input) => provide(fetchPullRequestStack(input)),
				stackInterval,
			);
			const stackSuggestion = yield* makeWatch(
				attention,
				kicks,
				(input) => provide(fetchPullRequestStackSuggestion(input)),
				stackInterval,
			);
			const overview = yield* makeWatch(
				attention,
				kicks,
				(input) => provide(fetchPullRequestOverview(input)),
				overviewInterval,
			);
			return {
				listOpenPullRequests: (cwd, owner, repo, options) =>
					provide(listOpenPullRequests(cwd, owner, repo, options)),
				getActionsJob: (input) => provide(getActionsJob(input)),
				getActionsJobLogs: (input) => provide(getActionsJobLogs(input)),
				rerunActionsJob: (input) =>
					provide(rerunActionsJob(input)).pipe(
						Effect.tap(() => kick(kicks, input)),
					),
				repository: (repoRoot) => provide(repository(repoRoot)),
				repositoryByName: (repoRoot, owner, repo) =>
					provide(repositoryByName(repoRoot, owner, repo)),
				pullRequest: (repoRoot) => provide(pullRequest(repoRoot)),
				pullRequestByNumber: (repoRoot, owner, repo, number) =>
					provide(pullRequestByNumber(repoRoot, owner, repo, number)),
				pullRequestState: (cwd, owner, repo, number) =>
					provide(fetchPullRequestState(cwd, owner, repo, number)),
				pullRequestStates: (cwd, owner, repo) =>
					provide(fetchPullRequestStates(cwd, owner, repo)),
				pullRequestsContainingCommit: (cwd, owner, repo, sha) =>
					provide(fetchPullRequestsContainingCommit(cwd, owner, repo, sha)),
				search: (cwd, query, repos, state, closedWindow) =>
					provide(searchPullRequests(cwd, query, repos, state, closedWindow)),
				searchRepositories: (cwd, query) =>
					provide(searchRepositories(cwd, query)),
				checks: (input) => provide(fetchPullRequestChecks(input)),
				checksSnapshot: (input) =>
					provide(fetchPullRequestChecksSnapshot(input)),
				approveWorkflowRuns: (input) =>
					provide(approveWorkflowRuns(input)).pipe(
						Effect.onExit(() => kick(kicks, input)),
					),
				overview: (input) => provide(fetchPullRequestOverview(input)),
				stack: (input) => provide(fetchPullRequestStack(input)),
				stackSuggestion: (input) =>
					provide(fetchPullRequestStackSuggestion(input)),
				createStack: (input) =>
					createPullRequestStack(input).pipe(
						provide,
						Effect.tap(() =>
							Effect.all(
								input.numbers.map((number) =>
									kick(kicks, {
										owner: input.owner,
										repo: input.repo,
										number,
									}),
								),
								{ discard: true },
							),
						),
					),
				mergeability: (repoRoot, owner, repo, number) =>
					provide(fetchPullRequestMergeability(repoRoot, owner, repo, number)),
				mergeMethods: (repoRoot, owner, repo) =>
					provide(fetchRepoMergeMethods(repoRoot, owner, repo)),
				merge: (repoRoot, owner, repo, number, method, matchHeadCommit) =>
					mergePullRequest(
						repoRoot,
						owner,
						repo,
						number,
						method,
						matchHeadCommit,
					).pipe(
						provide,
						Effect.tap(() => kick(kicks, { owner, repo, number })),
					),
				mergeStack: (repoRoot, owner, repo, number, method, matchHeadCommit) =>
					mergeStackPullRequest(
						repoRoot,
						owner,
						repo,
						number,
						method,
						matchHeadCommit,
					).pipe(
						provide,
						Effect.tap(() => kick(kicks, { owner, repo, number })),
					),
				markReady: (repoRoot, owner, repo, number) =>
					markPullRequestReady(repoRoot, owner, repo, number).pipe(
						provide,
						Effect.tap(() => kick(kicks, { owner, repo, number })),
					),
				watchChecks: (input) => watchFromMap(checks, input),
				watchMergeStatus: (input) => watchFromMap(mergeStatus, input),
				watchStack: (input) => watchFromMap(stack, input),
				watchStackSuggestion: (input) => watchFromMap(stackSuggestion, input),
				watchOverview: (input) => watchFromMap(overview, input),
			} satisfies GitHub["Service"];
		}),
	),
};
