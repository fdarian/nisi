import { resolveBin } from "@repo/bin-resolver";
import { Effect, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { GitCommandError } from "./errors.ts";

type ProcessResult = {
	readonly stdout: string;
	readonly stderr: string;
	readonly exitCode: number;
};

/** What {@link ghResult} (and {@link gitResult}) resolve to — exported so callers that branch on a lenient result's `exitCode`/`stderr` (rather than just piping it into a decoder) can name the type. */
export type GhResult = ProcessResult;

/**
 * Every `git`/`gh` invocation goes through this — the one place that's
 * bitten us before (a bare `"gh"` silently failing to spawn under a GUI
 * app's minimal `PATH`, see `resolveBin` above) and the one place worth
 * logging every spawn from, rather than scattering `Effect.log` across each
 * caller. Debug level: a single `sessions.open` alone shells out several of
 * these, so this would flood `Info` output.
 */
const logSpawnStart = (command: string, args: ReadonlyArray<string>) =>
	Effect.logDebug("spawning process", { command, args });

const logSpawnFailure = (
	command: string,
	args: ReadonlyArray<string>,
	cause: unknown,
) =>
	Effect.logWarning("process failed to spawn", {
		command,
		args,
		cause,
	});

const logSpawnDone = (
	command: string,
	args: ReadonlyArray<string>,
	exitCode: number,
) => Effect.logDebug("process exited", { command, args, exitCode });

const spawnFailure = (
	command: string,
	args: ReadonlyArray<string>,
	cwd: string,
	cause: unknown,
) =>
	new GitCommandError({
		command,
		args,
		cwd,
		exitCode: null,
		stderr: "",
		cause,
	});

/**
 * Runs a command to completion and reports its exit code rather than failing
 * on a non-zero one — for callers where "the command ran and said no" (e.g.
 * `gh pr view` with no PR) is an expected outcome, not an error.
 */
const runResult = (
	cwd: string,
	command: string,
	args: ReadonlyArray<string>,
	input?: string,
): Effect.Effect<
	ProcessResult,
	GitCommandError,
	ChildProcessSpawner.ChildProcessSpawner
> =>
	Effect.scoped(
		Effect.gen(function* () {
			yield* logSpawnStart(command, args);

			const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
			const command_ = ChildProcess.make(command, args, {
				cwd,
				...(input === undefined
					? {}
					: { stdin: Stream.succeed(new TextEncoder().encode(input)) }),
			});
			const handle = yield* spawner.spawn(command_).pipe(
				Effect.mapError((cause) => spawnFailure(command, args, cwd, cause)),
				Effect.tapError((error) => logSpawnFailure(command, args, error.cause)),
			);

			const [stdout, stderr, exitCode] = yield* Effect.all(
				[
					Stream.decodeText(handle.stdout).pipe(Stream.mkString),
					Stream.decodeText(handle.stderr).pipe(Stream.mkString),
					handle.exitCode,
				],
				{ concurrency: "unbounded" },
			).pipe(
				Effect.mapError((cause) => spawnFailure(command, args, cwd, cause)),
			);

			yield* Effect.annotateCurrentSpan({ exitCode });
			yield* logSpawnDone(command, args, exitCode);
			return { stdout, stderr, exitCode };
		}),
	).pipe(
		Effect.withSpan("subprocess", {
			attributes: {
				command,
				args: args.map((arg) =>
					arg.length > 256 ? `${arg.slice(0, 256)}…` : arg,
				),
			},
		}),
	);

/** Same as {@link runResult}, but fails when the command exits non-zero. */
export const runText = (
	cwd: string,
	command: string,
	args: ReadonlyArray<string>,
	input?: string,
): Effect.Effect<
	string,
	GitCommandError,
	ChildProcessSpawner.ChildProcessSpawner
> =>
	runResult(cwd, command, args, input).pipe(
		Effect.flatMap((result) =>
			result.exitCode === 0
				? Effect.succeed(result.stdout)
				: Effect.fail(
						new GitCommandError({
							command,
							args,
							cwd,
							exitCode: result.exitCode,
							stderr: result.stderr,
							cause: new Error(
								`${command} ${args.join(" ")} exited with code ${result.exitCode}: ${result.stderr}`,
							),
						}),
					),
		),
	);

/** Raw stdout bytes — for `cat-file --batch`, whose payload isn't guaranteed to be valid UTF-8. */
export const runBytes = (
	cwd: string,
	command: string,
	args: ReadonlyArray<string>,
	input?: string,
): Effect.Effect<
	Buffer,
	GitCommandError,
	ChildProcessSpawner.ChildProcessSpawner
> =>
	Effect.scoped(
		Effect.gen(function* () {
			yield* logSpawnStart(command, args);

			const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
			const command_ = ChildProcess.make(command, args, {
				cwd,
				...(input === undefined
					? {}
					: { stdin: Stream.succeed(new TextEncoder().encode(input)) }),
			});
			const handle = yield* spawner.spawn(command_).pipe(
				Effect.mapError((cause) => spawnFailure(command, args, cwd, cause)),
				Effect.tapError((error) => logSpawnFailure(command, args, error.cause)),
			);

			const [chunks, stderr, exitCode] = yield* Effect.all(
				[
					Stream.runCollect(handle.stdout),
					Stream.decodeText(handle.stderr).pipe(Stream.mkString),
					handle.exitCode,
				],
				{ concurrency: "unbounded" },
			).pipe(
				Effect.mapError((cause) => spawnFailure(command, args, cwd, cause)),
			);

			yield* Effect.annotateCurrentSpan({ exitCode });
			yield* logSpawnDone(command, args, exitCode);

			if (exitCode !== 0) {
				return yield* new GitCommandError({
					command,
					args,
					cwd,
					exitCode,
					stderr,
					cause: new Error(
						`${command} ${args.join(" ")} exited with code ${exitCode}: ${stderr}`,
					),
				});
			}

			return Buffer.concat(chunks);
		}),
	).pipe(
		Effect.withSpan("subprocess", {
			attributes: {
				command,
				args: args.map((arg) =>
					arg.length > 256 ? `${arg.slice(0, 256)}…` : arg,
				),
			},
		}),
	);

/** One line of merged stdout/stderr, or the terminal exit code that ends the stream. */
export type StreamedOutput =
	| { readonly type: "line"; readonly text: string }
	| { readonly type: "exit"; readonly exitCode: number };

/**
 * Progress output redraws one line with `\r`; only the last redraw is worth
 * showing. A trailing `\r` (from `\r\n`) is dropped first so it doesn't
 * select an empty segment.
 */
const finalCarriageReturnSegment = (line: string): string => {
	const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line;
	return trimmed.slice(trimmed.lastIndexOf("\r") + 1);
};

const toProgressLines = <E, R>(
	bytes: Stream.Stream<Uint8Array, E, R>,
): Stream.Stream<string, E, R> =>
	Stream.decodeText(bytes).pipe(
		Stream.mapAccum(
			() => "",
			(pending, chunk) => {
				const text = pending + chunk;
				const lastNewline = text.lastIndexOf("\n");
				if (lastNewline === -1) return [text, []] as const;
				return [
					text.slice(lastNewline + 1),
					text
						.slice(0, lastNewline)
						.split("\n")
						.map(finalCarriageReturnSegment),
				] as const;
			},
			{
				onHalt: (pending) =>
					pending === "" ? [] : [finalCarriageReturnSegment(pending)],
			},
		),
		Stream.filter((line) => line !== ""),
	);

/**
 * Runs a command and streams its output as it arrives: stdout and stderr
 * merged line by line (each split on its own, so a partial line on one never
 * splices into the other), then a single `exit` item. A non-zero exit is not
 * a stream failure; the error channel only carries a process that couldn't
 * be spawned or read.
 *
 * `GIT_TERMINAL_PROMPT=0` is set by {@link gitStream} so a missing credential
 * fails instead of waiting on a prompt nobody can answer.
 */
const runStream = (
	cwd: string,
	command: string,
	args: ReadonlyArray<string>,
	env: Record<string, string>,
): Stream.Stream<
	StreamedOutput,
	GitCommandError,
	ChildProcessSpawner.ChildProcessSpawner
> =>
	Stream.unwrap(
		Effect.gen(function* () {
			yield* logSpawnStart(command, args);

			const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
			const handle = yield* spawner
				.spawn(ChildProcess.make(command, args, { cwd, env, extendEnv: true }))
				.pipe(
					Effect.mapError((cause) => spawnFailure(command, args, cwd, cause)),
					Effect.tapError((error) =>
						logSpawnFailure(command, args, error.cause),
					),
				);

			const lines = Stream.merge(
				toProgressLines(handle.stdout),
				toProgressLines(handle.stderr),
			).pipe(
				Stream.map((text): StreamedOutput => ({ type: "line", text })),
				Stream.mapError((cause) => spawnFailure(command, args, cwd, cause)),
			);
			const exit = Stream.fromEffect(
				handle.exitCode.pipe(
					Effect.tap((exitCode) => logSpawnDone(command, args, exitCode)),
					Effect.map(
						(exitCode): StreamedOutput => ({ type: "exit", exitCode }),
					),
					Effect.mapError((cause) => spawnFailure(command, args, cwd, cause)),
				),
			);
			return Stream.concat(lines, exit);
		}),
	);

/**
 * Resolved once per process rather than per call — `resolveBin` only reads
 * `PATH`/`process.env` and the filesystem, neither of which changes over the
 * sidecar's lifetime, so there's no correctness reason to repeat the lookup
 * on every `git`/`gh` invocation.
 *
 * Both go through `@repo/bin-resolver` rather than the bare command name for
 * the same reason as `sidecar/harness/model-discovery.ts`'s harness
 * CLIs: a macOS `.app` launched from Finder/`open` inherits a minimal `PATH`
 * (no login shell startup files ever run), so a bare `"gh"` — commonly
 * installed via Homebrew at `/opt/homebrew/bin`, not on that minimal `PATH`
 * — would silently fail to spawn in the built app even though it resolves
 * fine from an interactive dev shell. `git` itself usually still resolves
 * (Apple ships one at `/usr/bin/git`, which *is* on the minimal `PATH`), but
 * a Homebrew-installed `git` takes the same exposure, so it's resolved the
 * same way for consistency rather than as a special case.
 */
const GIT_BIN = resolveBin("git", "NISI_GIT_BIN");
const GH_BIN = resolveBin("gh", "NISI_GH_BIN");

export const git = (cwd: string, args: ReadonlyArray<string>, input?: string) =>
	runText(cwd, GIT_BIN, args, input);

export const gitResult = (
	cwd: string,
	args: ReadonlyArray<string>,
	input?: string,
) => runResult(cwd, GIT_BIN, args, input);

export const gitBytes = (
	cwd: string,
	args: ReadonlyArray<string>,
	input?: string,
) => runBytes(cwd, GIT_BIN, args, input);

/** Streaming counterpart of {@link gitResult}; see {@link runStream}. */
export const gitStream = (cwd: string, args: ReadonlyArray<string>) =>
	runStream(cwd, GIT_BIN, args, { GIT_TERMINAL_PROMPT: "0" });

/** Streaming counterpart of {@link ghResult}; see {@link runStream}. */
export const ghStream = (cwd: string, args: ReadonlyArray<string>) =>
	runStream(cwd, GH_BIN, args, { GH_PROMPT_DISABLED: "1" });

export const spawnCatFile = (cwd: string) =>
	Effect.gen(function* () {
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
		const args = ["cat-file", "--batch-command", "--buffer"];
		return yield* spawner
			.spawn(ChildProcess.make(GIT_BIN, args, { cwd, stderr: "pipe" }))
			.pipe(
				Effect.mapError((cause) => spawnFailure(GIT_BIN, args, cwd, cause)),
			);
	}).pipe(Effect.withSpan("git.cat-file.spawn"));

export const gh = (cwd: string, args: ReadonlyArray<string>) =>
	runText(cwd, GH_BIN, args);

export const ghResult = (cwd: string, args: ReadonlyArray<string>) =>
	runResult(cwd, GH_BIN, args);
