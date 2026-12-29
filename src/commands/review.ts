import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Command, Flag } from "effect/cli";
import {
  renderJsonReport,
  renderTerminalReport,
} from "../output/report-renderer";
import {
  renderJsonRequestPreview,
  renderTerminalRequestPreview,
} from "../output/request-preview-renderer";
import {
  previewReviewRequest,
  type ReviewConfigOverrides,
  type ReviewExitDecision,
  reviewExitCodes,
  runGatedReview,
} from "../use-cases/run-review";
import { renderReviewError } from "./review-error-renderer";

const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Render command output as JSON."),
);
const dryRunRequestFlag = Flag.Boolean("dry-run-request").pipe(
  Flag.withDefault(false),
  Flag.withDescription(
    "Preview the exact normalized request without invoking the review engine.",
  ),
);
const baseFlag = Flag.String("base").pipe(
  Flag.map((value) => value.trim()),
  Flag.filter((value) => value.length > 0, () => "base must not be empty"),
  Flag.optional,
  Flag.withDescription(
    "Review every change since the merge base with this ref, including commits, uncommitted changes, and untracked files.",
  ),
);
const privacyFlag = Flag.Literals("privacy", [
  "local-only",
  "cloud-allowed",
]).pipe(
  Flag.optional,
  Flag.withDescription("Control whether cloud review transports are allowed."),
);
const optionalNonEmptyFlag = (name: string, description: string) =>
  Flag.String(name).pipe(
    // Trim first: a whitespace-only value is not a selection, and a padded one
    // must not reach config resolution with its padding intact.
    Flag.map((value) => value.trim()),
    Flag.filter((value) => value.length > 0, () => `${name} must not be empty`),
    Flag.optional,
    Flag.withDescription(description),
  );
const engineFlag = optionalNonEmptyFlag(
  "engine",
  "Use codex-cli with a local ChatGPT login (codex login). The fake engine is for tests only.",
);
const providerFlag = optionalNonEmptyFlag(
  "provider",
  "Override the review provider.",
);
const modelFlag = optionalNonEmptyFlag("model", "Override the reviewer model.");
const directoryFlag = Flag.Directory("dir").pipe(
  Flag.optional,
  Flag.withDescription("Select the Git working-tree repository."),
);
const optionalPositiveIntegerFlag = (name: string, description: string) =>
  Flag.Int(name).pipe(
    Flag.filter((value) => value > 0, () => `${name} must be greater than 0`),
    Flag.optional,
    Flag.withDescription(description),
  );
const failOnFlag = Flag.Literals("fail-on", ["important", "nit"]).pipe(
  Flag.optional,
  Flag.withDescription(
    "Exit 1 when a finding at or above this severity is reported (important, or nit to include nits).",
  ),
);
const timeoutFlag = optionalPositiveIntegerFlag(
  "timeout-ms",
  "Override the review timeout in milliseconds.",
);
const concurrencyFlag = optionalPositiveIntegerFlag(
  "concurrency",
  "Override review concurrency.",
);

const setExitCode = (exitCode: number) =>
  Effect.sync(() => {
    process.exitCode = exitCode;
  });

/** A failed or misused command never yields a trustworthy conclusion. */
const reportCommandFailure = (message: string) =>
  Console.error(message).pipe(
    Effect.andThen(setExitCode(reviewExitCodes.noTrustedConclusion)),
  );

const renderTerminalExitDecision = (
  decision: ReviewExitDecision,
  failOn: string | undefined,
): ReadonlyArray<string> => {
  switch (decision.reason) {
    case "incomplete-coverage":
      return [
        "",
        `Result: no trustworthy conclusion. ${decision.unreviewedFiles} changed file(s) were not fully reviewed because of resource limits (exit code 2).`,
      ];
    case "gated-findings":
      return [
        "",
        `Result: ${decision.gatedFindings} finding(s) at or above severity ${decision.failOn} (exit code 1).`,
      ];
    case "passed":
      return failOn === undefined
        ? []
        : ["", `Result: passed. No finding at or above severity ${failOn}.`];
  }
};

interface ReviewConfigFlags {
  readonly concurrency: Option.Option<number>;
  readonly engine: Option.Option<string>;
  readonly failOn: Option.Option<"important" | "nit">;
  readonly model: Option.Option<string>;
  readonly privacy: Option.Option<"local-only" | "cloud-allowed">;
  readonly provider: Option.Option<string>;
  readonly timeoutMs: Option.Option<number>;
}

const collectCliConfigOverrides = (
  flags: ReviewConfigFlags,
): ReviewConfigOverrides => ({
  ...(Option.isSome(flags.privacy) && { privacy: flags.privacy.value }),
  ...(Option.isSome(flags.engine) && { engine: flags.engine.value }),
  ...(Option.isSome(flags.failOn) && { failOn: flags.failOn.value }),
  ...(Option.isSome(flags.provider) && { provider: flags.provider.value }),
  ...(Option.isSome(flags.model) && { model: flags.model.value }),
  ...(Option.isSome(flags.timeoutMs) && { timeoutMs: flags.timeoutMs.value }),
  ...(Option.isSome(flags.concurrency) && {
    concurrency: flags.concurrency.value,
  }),
});

export const reviewCommand = Command.make("review", {
  base: baseFlag,
  concurrency: concurrencyFlag,
  dir: directoryFlag,
  dryRunRequest: dryRunRequestFlag,
  engine: engineFlag,
  failOn: failOnFlag,
  json: jsonFlag,
  model: modelFlag,
  privacy: privacyFlag,
  provider: providerFlag,
  timeoutMs: timeoutFlag,
}).pipe(
  Command.withDescription("Review local Git changes."),
  Command.withHandler((cliOptions) => {
    const input = {
      scope: Option.isSome(cliOptions.base)
        ? { kind: "branch" as const, baseRef: cliOptions.base.value }
        : { kind: "uncommitted" as const },
      ...(Option.isSome(cliOptions.dir) && {
        repositoryPath: cliOptions.dir.value,
      }),
      configOverrides: collectCliConfigOverrides(cliOptions),
    } as const;
    const output = cliOptions.dryRunRequest
      ? previewReviewRequest(input).pipe(
        Effect.map((request) => ({
          rendered: cliOptions.json
            ? renderJsonRequestPreview(request)
            : renderTerminalRequestPreview(request),
          exitCode: reviewExitCodes.passed,
        })),
      )
      : runGatedReview(input).pipe(
        Effect.map(({ report, failOn, decision }) => ({
          rendered: cliOptions.json
            ? renderJsonReport(report)
            : [
              renderTerminalReport(report),
              ...renderTerminalExitDecision(decision, failOn),
            ].join("\n"),
          exitCode: decision.exitCode,
        })),
      );

    return output.pipe(
      Effect.flatMap(({ rendered, exitCode }) =>
        Console.log(rendered).pipe(Effect.andThen(setExitCode(exitCode)))
      ),
      Effect.matchEffect({
        onFailure: (error) =>
          reportCommandFailure(renderReviewError(error)),
        onSuccess: () => Effect.void,
      }),
    );
  }),
);
