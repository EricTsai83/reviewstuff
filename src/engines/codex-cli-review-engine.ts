import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import type { ReviewCandidateFinding } from "../domain/finding";
import type { ReviewRequestV1 } from "../review/review-request";
import * as CommandRunner from "../platform/command-runner";
import * as ScratchDirectory from "../platform/scratch-directory";
import {
  ReviewEngine,
  ReviewEngineAuthenticationError,
  ReviewEngineConfigurationError,
  ReviewEngineEmptyOutputError,
  type ReviewEngineError,
  type ReviewEngineExecution,
  ReviewEngineFailure,
  ReviewEngineResponseTooLargeError,
  ReviewEngineTimeoutError,
} from "./review-engine";
import { decodeReviewOutputText, reviewOutputJsonSchema } from "./review-output";

export const codexCliProvider = "codex-cli";
/** Used when no model is selected: Codex then picks its own default model. */
export const codexCliDefaultModel = "default";

/** Progress output is discarded; the bound only stops a runaway process. */
const codexOutputMaxBytes = 4 * 1024 * 1024;
/** The findings message is small; a larger one is a malfunction. */
const lastMessageMaxBytes = 1024 * 1024;
const outputSchemaFile = "output-schema.json";
const lastMessageFile = "last-message.json";

/**
 * Runs `codex exec` as a model call, not as an agent. reviewstuff already
 * assembled the diff, so Codex runs in an empty scratch directory with no
 * repository to read, with its shell tool and project instructions disabled,
 * and without the user's config or rules. Its final message must match the
 * same JSON Schema the API engines use.
 */
export const codexCliArguments = (
  model: string,
  directory: Pick<ScratchDirectory.ScratchDirectoryHandle, "file">,
): ReadonlyArray<string> => [
  "exec",
  "--ephemeral",
  "--ignore-user-config",
  "--ignore-rules",
  "--skip-git-repo-check",
  "--sandbox",
  "read-only",
  "--disable",
  "shell_tool",
  "-c",
  "project_doc_max_bytes=0",
  "--color",
  "never",
  "--output-schema",
  directory.file(outputSchemaFile),
  "--output-last-message",
  directory.file(lastMessageFile),
  ...(model === codexCliDefaultModel ? [] : ["--model", model]),
  // Read the prompt from stdin, so repository data never appears in argv.
  "-",
];

/**
 * The exact text sent on stdin: the system instructions followed by the same
 * prompt and context JSON that `--dry-run-request` previews.
 */
export const buildCodexPrompt = (request: ReviewRequestV1): string =>
  [
    request.systemInstructions,
    "",
    JSON.stringify({ prompt: request.prompt, context: request.context }),
    "",
  ].join("\n");

const authenticationFailure = /\b(log ?in|logged in|401|unauthorized|api key)\b/iu;

const mapCommandError = (
  timeoutMilliseconds: number,
) =>
(error: CommandRunner.CommandExecutionError): ReviewEngineError =>
  Match.valueTags(error, {
    CommandStartError: () =>
      new ReviewEngineConfigurationError({
        engine: codexCliProvider,
        field: "codex",
        message:
          "The codex executable could not be started. Install the Codex CLI and run `codex login`, or set CODEX_API_KEY.",
      }),
    CommandTimeoutError: () =>
      new ReviewEngineTimeoutError({
        provider: codexCliProvider,
        timeoutMilliseconds,
      }),
    CommandOutputLimitError: (cause) =>
      new ReviewEngineResponseTooLargeError({
        provider: codexCliProvider,
        maxBytes: cause.maxOutputBytes,
        observedBytes: cause.observedOutputBytes,
      }),
    CommandProcessError: (cause) =>
      new ReviewEngineFailure({
        message: "The Codex CLI process failed while running.",
        cause,
      }),
    CommandTerminationError: (cause) =>
      new ReviewEngineFailure({
        message: "The Codex CLI process could not be stopped.",
        cause,
      }),
  });

const review = (
  runner: CommandRunner.Service,
  scratch: ScratchDirectory.Service,
  model: string,
  request: ReviewRequestV1,
  execution: ReviewEngineExecution,
): Effect.Effect<ReadonlyArray<ReviewCandidateFinding>, ReviewEngineError> =>
  scratch.use((directory) =>
    Effect.gen(function* () {
      yield* directory.writeFile(
        outputSchemaFile,
        JSON.stringify(reviewOutputJsonSchema),
      );
      const result = yield* runner.run({
        program: "codex",
        args: codexCliArguments(model, directory),
        workingDirectory: directory.path,
        stdin: buildCodexPrompt(request),
        timeout: execution.timeoutMilliseconds,
        maxOutputBytes: codexOutputMaxBytes,
      }).pipe(Effect.mapError(mapCommandError(execution.timeoutMilliseconds)));

      if (result.exitCode !== 0) {
        // stderr may echo repository data, so it stays in `cause` only.
        return yield* authenticationFailure.test(result.stderr)
          ? new ReviewEngineAuthenticationError({ provider: codexCliProvider })
          : new ReviewEngineFailure({
            message: `The Codex CLI exited with code ${result.exitCode}.`,
            cause: result.stderr,
          });
      }

      const lastMessage = yield* directory.readFile(
        lastMessageFile,
        lastMessageMaxBytes,
      );
      if (lastMessage.trim().length === 0) {
        return yield* new ReviewEngineEmptyOutputError({
          provider: codexCliProvider,
        });
      }

      return yield* decodeReviewOutputText(codexCliProvider, lastMessage);
    })
  ).pipe(
    Effect.catchTag("ScratchDirectoryError", (cause) =>
      Effect.fail(
        new ReviewEngineFailure({
          message: `The Codex CLI scratch directory could not ${cause.operation} a file.`,
          cause,
        }),
      )),
  );

export const make = (
  runner: CommandRunner.Service,
  scratch: ScratchDirectory.Service,
  model: string,
): ReviewEngine["Service"] =>
  ReviewEngine.of({
    transport: "cloud",
    review: (request, execution) =>
      review(runner, scratch, model, request, execution),
  });
