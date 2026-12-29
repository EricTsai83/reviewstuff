import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

export interface CommandRequest {
  readonly program: string;
  readonly args?: ReadonlyArray<string>;
  readonly workingDirectory?: string;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly timeout: Duration.Input;
  readonly maxOutputBytes: number;
  /** Reject lossy decoding when stdout contains file names or configuration. */
  readonly strictUtf8Stdout?: boolean;
  /**
   * Text written to the child's stdin, which is then closed. Callers bound its
   * size; absent means stdin is left as an unused pipe.
   */
  readonly stdin?: string;
}

export interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export class CommandStartError extends Data.TaggedError("CommandStartError")<{
  readonly program: string;
  readonly cause: unknown;
}> {}

export class CommandTimeoutError extends Data.TaggedError(
  "CommandTimeoutError",
)<{
  readonly program: string;
  readonly timeoutMilliseconds: number;
}> {}

export class CommandOutputLimitError extends Data.TaggedError(
  "CommandOutputLimitError",
)<{
  readonly program: string;
  readonly maxOutputBytes: number;
  readonly observedOutputBytes: number;
}> {}

export type CommandProcessPhase = "stdout" | "stderr" | "exit-code" | "decode-stdout";

export class CommandProcessError extends Data.TaggedError(
  "CommandProcessError",
)<{
  readonly program: string;
  readonly phase: CommandProcessPhase;
  readonly cause: unknown;
}> {}

export class CommandTerminationError extends Data.TaggedError(
  "CommandTerminationError",
)<{
  readonly program: string;
  readonly cause: unknown;
}> {}

export type CommandExecutionError =
  | CommandStartError
  | CommandTimeoutError
  | CommandOutputLimitError
  | CommandProcessError
  | CommandTerminationError;

export class CommandRunner extends Context.Service<
  CommandRunner,
  {
    readonly run: (
      request: CommandRequest,
    ) => Effect.Effect<CommandResult, CommandExecutionError>;
  }
>()("reviewstuff/CommandRunner") {}

export type Service = CommandRunner["Service"];

const terminateChildProcess = (
  childProcess: ChildProcessSpawner.ChildProcessHandle,
  program: string,
): Effect.Effect<void, CommandTerminationError> =>
  childProcess.isRunning.pipe(
    Effect.flatMap((isRunning) =>
      isRunning ? childProcess.kill({ killSignal: "SIGKILL" }) : Effect.void,
    ),
    Effect.mapError(
      (cause) => new CommandTerminationError({ program, cause }),
    ),
  );

const collectOutputStream = (
  stream: Stream.Stream<Uint8Array, unknown>,
  request: CommandRequest,
  combinedOutputBytes: Ref.Ref<number>,
  phase: Extract<CommandProcessPhase, "stdout" | "stderr">,
): Effect.Effect<string, CommandProcessError | CommandOutputLimitError> =>
  stream.pipe(
    Stream.mapError(
      (cause) =>
        new CommandProcessError({
          program: request.program,
          phase,
          cause,
        }),
    ),
    Stream.tap((chunk) =>
      // Both pipes share one budget so a command cannot bypass the limit by
      // splitting output between stdout and stderr.
      Ref.updateAndGet(
        combinedOutputBytes,
        (count) => count + chunk.byteLength,
      ).pipe(
        Effect.flatMap((count) =>
          count > request.maxOutputBytes
            ? Effect.fail(
                new CommandOutputLimitError({
                  program: request.program,
                  maxOutputBytes: request.maxOutputBytes,
                  observedOutputBytes: count,
                }),
              )
            : Effect.void,
        ),
      ),
    ),
    // Bytes are joined before decoding because a multi-byte UTF-8 sequence can
    // span two chunks; decoding per chunk would drop or corrupt its tail.
    Stream.runFold(
      (): Array<Uint8Array> => [],
      (chunks, chunk) => {
        chunks.push(chunk);
        return chunks;
      },
    ),
    Effect.flatMap((chunks) => {
      const bytes = Buffer.concat(chunks);
      if (phase !== "stdout" || !request.strictUtf8Stdout) {
        return Effect.succeed(bytes.toString("utf8"));
      }
      return Effect.try({
        try: () => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
        catch: (cause) => new CommandProcessError({ program: request.program, phase: "decode-stdout", cause }),
      });
    }),
  );

const runCommand = (
  request: CommandRequest,
): Effect.Effect<
  CommandResult,
  CommandExecutionError,
  ChildProcessSpawner.ChildProcessSpawner
> => {
  const command = ChildProcess.make(
    request.program,
    request.args ?? [],
    {
      ...(request.workingDirectory === undefined
        ? {}
        : { cwd: request.workingDirectory }),
      ...(request.environment === undefined
        ? {}
        : { env: request.environment, extendEnv: true }),
      ...(request.stdin === undefined
        ? {}
        : { stdin: Stream.make(new TextEncoder().encode(request.stdin)) }),
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  return Effect.gen(function* () {
    // Cleanup runs outside the timeout region, so the handle must remain
    // reachable even when startup or stream collection is interrupted.
    const childProcessRef = yield* Ref.make<
      ChildProcessSpawner.ChildProcessHandle | undefined
    >(undefined);

    const execute = Effect.gen(function* () {
      const childProcess = yield* command.pipe(
        Effect.mapError(
          (cause) =>
            new CommandStartError({ program: request.program, cause }),
        ),
      );
      yield* Ref.set(childProcessRef, childProcess);
      const combinedOutputBytes = yield* Ref.make(0);

      // Drain both pipes while waiting for exit. Sequential draining can let
      // one full OS pipe block the child process and deadlock the command.
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          collectOutputStream(
            childProcess.stdout,
            request,
            combinedOutputBytes,
            "stdout",
          ),
          collectOutputStream(
            childProcess.stderr,
            request,
            combinedOutputBytes,
            "stderr",
          ),
          childProcess.exitCode.pipe(
            Effect.mapError((cause) =>
              new CommandProcessError({
                program: request.program,
                phase: "exit-code",
                cause,
              })
            ),
          ),
        ],
        { concurrency: 3 },
      );

      return { stdout, stderr, exitCode };
    }).pipe(
      Effect.timeoutOrElse({
        duration: request.timeout,
        orElse: () =>
          Effect.fail(
            new CommandTimeoutError({
              program: request.program,
              timeoutMilliseconds: Duration.toMillis(request.timeout),
            }),
          ),
      }),
    );

    // Keep cleanup uninterruptible and prefer its failure over the command
    // failure, including a timeout, so a failed kill is never hidden.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const result = yield* Effect.exit(restore(execute));
        const childProcess = yield* Ref.get(childProcessRef);
        if (childProcess !== undefined) {
          yield* terminateChildProcess(childProcess, request.program);
        }
        return yield* result;
      })
    ).pipe(Effect.scoped);
  });
};

export const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return CommandRunner.of({
    run: (request) =>
      runCommand(request).pipe(
        Effect.provideService(
          ChildProcessSpawner.ChildProcessSpawner,
          spawner,
        ),
      ),
  });
});

export const layer: Layer.Layer<
  CommandRunner,
  never,
  ChildProcessSpawner.ChildProcessSpawner
> = Layer.effect(CommandRunner, make);
