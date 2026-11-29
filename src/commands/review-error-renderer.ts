import * as Duration from "effect/Duration";
import * as Match from "effect/Match";
import { escapeTerminalText } from "../output/report-renderer";
import type { RunReviewError } from "../use-cases/run-review";

type GitCommandError = Extract<
  RunReviewError,
  { readonly _tag: "GitCommandError" }
>;

const renderGitCommandFailure = (error: GitCommandError): string => {
  const summary = `Git ${error.operation} failed with exit code ${error.exitCode}.`;
  const guidance = (() => {
    switch (error.failure) {
      case "index-locked":
        return "The Git index is locked. Make sure no other Git process is running, then remove a stale .git/index.lock file.";
      case "permission-denied":
        return "Git could not access a repository file because permission was denied.";
      case "repository-corrupt":
        return "Git reported corrupt repository data. Run `git fsck` for details.";
      case "unsafe-repository":
        return "Git refused the repository because its ownership is considered unsafe. Verify the directory owner, then configure `safe.directory` only if you trust it.";
      case "unknown":
        return "Run `git status` in the repository for more details.";
    }
  })();

  return `${summary} ${guidance}`;
};

const renderUnmergedPaths = (paths: ReadonlyArray<string>): string => {
  return [
    "Review cannot start because unresolved merge conflicts exist:",
    "",
    ...paths.map((path) => `- ${escapeTerminalText(path)}`),
    "",
    "Resolve and stage these files, or abort the merge/rebase, then run review again.",
  ].join("\n");
};

type GitExecutionError = Extract<
  RunReviewError,
  { readonly _tag: "GitExecutionError" }
>;

const renderGitExecutionFailure = (error: GitExecutionError): string => {
  switch (error.failure) {
    case "command-start":
      return `Unable to start Git while attempting to ${error.operation}.`;
    case "command-termination":
      return `Unable to terminate Git after ${error.operation}.`;
  }
};

type ConfigFileParseFailure = Extract<
  RunReviewError,
  { readonly _tag: "ConfigFileParseError" }
>["failure"];

const configParseFailureMessage = (
  failure: ConfigFileParseFailure,
): string => {
  switch (failure) {
    case "alias":
      return "Aliases are not supported.";
    case "anchor":
      return "Anchors are not supported.";
    case "custom-tag":
      return "Custom tags are not supported.";
    case "duplicate-key":
      return "Mapping keys must be unique.";
    case "merge-key":
      return "Merge keys are not supported.";
    case "multiple-documents":
      return "Exactly one YAML document is required.";
    case "non-string-key":
      return "Mapping keys must be strings.";
    case "syntax":
      return "The YAML syntax is invalid.";
    case "unsupported-version":
      return "Only YAML 1.2 is supported.";
    case "unsupported-value":
      return "Only JSON-compatible YAML values are supported.";
    case "warning":
      return "The YAML parser could not interpret the file safely.";
  }
};

export const renderReviewError = (error: RunReviewError): string =>
  Match.valueTags(error, {
    ConfigFileReadError: (configError) =>
      `Unable to read config file ${escapeTerminalText(configError.path)}.`,
    ConfigFileParseError: (configError) =>
      `Invalid YAML config file ${escapeTerminalText(configError.path)} at line ${configError.line}, column ${configError.column}: ${configParseFailureMessage(configError.failure)}`,
    ConfigFileSchemaError: (configError) => {
      const fieldPath = configError.fieldPath.length === 0
        ? "<root>"
        : configError.fieldPath.join(".");

      return `Invalid config file ${escapeTerminalText(configError.path)} at ${fieldPath}: ${configError.constraint}`;
    },
    ReviewSelectionUnsupportedError: (selectionError) =>
      `Unsupported review selection: engine=${escapeTerminalText(selectionError.engine ?? "<not set>")}, provider=${escapeTerminalText(selectionError.provider ?? "<not set>")}, model=${escapeTerminalText(selectionError.model ?? "<not set>")}. This build supports ${selectionError.supportedSelections.map(escapeTerminalText).join("; ")}.`,
    GitBaseRefNotFoundError: (baseError) =>
      `The --base ref ${escapeTerminalText(baseError.ref)} does not name a commit in this repository. Check the branch name, or fetch it first (reviewstuff never fetches).`,
    GitMergeBaseUnavailableError: (baseError) =>
      baseError.reason === "no-head-commit"
        ? `Cannot review against ${escapeTerminalText(baseError.ref)}: HEAD has no commit yet. Commit once, or review without --base.`
        : `Cannot review against ${escapeTerminalText(baseError.ref)}: it shares no history with HEAD.`,
    ReviewEngineNotConfiguredError: (selectionError) =>
      `No review engine is configured. Set \`review.engine\` and \`review.model\` in .reviewstuff.yaml, or pass \`--engine\` and \`--model\`. This build supports ${selectionError.supportedSelections.map(escapeTerminalText).join("; ")}. The fake engine is for tests only and must be selected explicitly with \`--engine fake\`.`,
    ReviewCloudPrivacyError: () =>
      "Cloud review is disabled by privacy=local-only. Re-run with `--privacy cloud-allowed` or set `review.privacy: cloud-allowed` in .reviewstuff.yaml after confirming repository data may be sent to the configured provider.",
    ReviewTimeoutError: (timeoutError) =>
      `Review timed out after ${Duration.format(Duration.millis(timeoutError.timeoutMilliseconds))}.`,
    ReviewEngineFailure: (engineError) =>
      `Review engine failed: ${escapeTerminalText(engineError.message)}`,
    ReviewEngineAuthenticationError: (engineError) =>
      engineError.provider === "openai"
        ? "Review engine authentication failed for provider openai. Set OPENAI_API_KEY to a valid API key and try again."
        : engineError.provider === "codex-cli"
        ? "Review engine authentication failed for the Codex CLI. Run `codex login` to use a ChatGPT plan, or set CODEX_API_KEY, and try again."
        : `Review engine authentication failed for provider ${escapeTerminalText(engineError.provider)}.`,
    ReviewEngineConfigurationError: (engineError) =>
      `Invalid ${escapeTerminalText(engineError.engine)} configuration at ${escapeTerminalText(engineError.field)}: ${escapeTerminalText(engineError.message)}`,
    ReviewEngineTransportError: (engineError) => {
      const status = engineError.statusCode === undefined
        ? ""
        : ` with HTTP status ${engineError.statusCode}`;
      const identifiers = [
        ...(engineError.errorType === undefined
          ? []
          : [`type=${escapeTerminalText(engineError.errorType)}`]),
        ...(engineError.errorCode === undefined
          ? []
          : [`code=${escapeTerminalText(engineError.errorCode)}`]),
      ];
      const reported = identifiers.length === 0
        ? ""
        : ` The provider reported ${identifiers.join(", ")}.`;

      return `Review engine transport failed for provider ${escapeTerminalText(engineError.provider)}${status}.${reported}`;
    },
    ReviewEngineResponseTooLargeError: (engineError) =>
      `Review engine provider ${escapeTerminalText(engineError.provider)} returned more than ${engineError.maxBytes} bytes; the response was refused after ${engineError.observedBytes} bytes.`,
    ReviewEngineTimeoutError: (engineError) =>
      `Review engine request to ${escapeTerminalText(engineError.provider)} timed out after ${Duration.format(Duration.millis(engineError.timeoutMilliseconds))}.`,
    ReviewEngineRefusalError: (engineError) =>
      `Review engine provider ${escapeTerminalText(engineError.provider)} refused the request.`,
    ReviewEngineIncompleteError: (engineError) =>
      `Review engine provider ${escapeTerminalText(engineError.provider)} returned an incomplete response (${escapeTerminalText(engineError.reason)}).`,
    ReviewEngineEmptyOutputError: (engineError) =>
      `Review engine provider ${escapeTerminalText(engineError.provider)} returned no review output.`,
    ReviewEngineInvalidOutputError: (engineError) =>
      `Review engine provider ${escapeTerminalText(engineError.provider)} returned invalid ${escapeTerminalText(engineError.stage)} output.`,
    GitNotRepositoryError: (repositoryError) =>
      `Not a git repository (or any parent directory); detection exited with code ${repositoryError.exitCode}.`,
    GitRepositoryPathNotFoundError: (repositoryError) =>
      `Repository path does not exist: ${escapeTerminalText(repositoryError.path)}.`,
    GitWorkingTreeUnavailableError: () =>
      "The selected repository is not a Git working tree.",
    GitCommandError: renderGitCommandFailure,
    GitCommandTimeoutError: (timeoutError) =>
      `Git ${timeoutError.operation} timed out after ${Duration.format(Duration.millis(timeoutError.timeoutMilliseconds))}.`,
    GitCommandOutputLimitError: (outputLimitError) =>
      `Git ${outputLimitError.operation} produced at least ${outputLimitError.observedOutputBytes} bytes and exceeded the ${outputLimitError.maxOutputBytes} byte combined output limit.`,
    GitCommandProcessError: (processError) =>
      `Git ${processError.operation} failed while reading ${processError.phase}.`,
    GitChangedFileUnavailableError: (unavailableError) =>
      `Changed file became unavailable while reading the diff: ${escapeTerminalText(unavailableError.path)} [${escapeTerminalText(unavailableError.source)}].`,
    GitUnmergedPathsError: (conflictError) =>
      renderUnmergedPaths(conflictError.paths),
    GitInvalidOutputError: (invalidOutputError) =>
      `Git ${invalidOutputError.operation} returned invalid output (${invalidOutputError.outputBytes} byte(s)).`,
    GitExecutionError: renderGitExecutionFailure,
  });
