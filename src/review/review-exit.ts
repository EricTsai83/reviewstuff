import type { FindingSeverity } from "../domain/finding";
import type { ReviewFailOn } from "../domain/gate";
import type { ReviewReportV10 } from "../domain/report";

/**
 * The machine contract an AI factory or CI branches on.
 *
 * - `0`: the conclusion is trustworthy and no finding reaches the gate.
 * - `1`: the conclusion is trustworthy and a finding reaches the gate.
 * - `2`: incomplete review, failed command or usage error.
 */
export const reviewExitCodes = {
  passed: 0,
  gatedFindings: 1,
  noTrustedConclusion: 2,
} as const;

export type ReviewExitCode =
  (typeof reviewExitCodes)[keyof typeof reviewExitCodes];

export type ReviewExitDecision =
  | { readonly exitCode: 0; readonly reason: "passed" }
  | {
    readonly exitCode: 1;
    readonly reason: "gated-findings";
    readonly failOn: ReviewFailOn;
    readonly gatedFindings: number;
  }
  | {
    readonly exitCode: 2;
    readonly reason: "incomplete-review";
  };

/** Which severities each threshold gates. Pre-existing never gates. */
const gatedSeverities: Readonly<
  Record<ReviewFailOn, ReadonlySet<FindingSeverity>>
> = {
  important: new Set(["important"]),
  nit: new Set(["important", "nit"]),
};

export const decideReviewExit = (
  report: ReviewReportV10,
  failOn: ReviewFailOn | undefined,
): ReviewExitDecision => {
  if (report.verdict === "incomplete") {
    return {
      exitCode: reviewExitCodes.noTrustedConclusion,
      reason: "incomplete-review",
    };
  }

  if (failOn !== undefined) {
    const gated = gatedSeverities[failOn];
    const gatedFindings = report.findings.filter(
      (finding) => finding.status !== "dismissed" && gated.has(finding.severity),
    ).length;
    if (gatedFindings > 0) {
      return {
        exitCode: reviewExitCodes.gatedFindings,
        reason: "gated-findings",
        failOn,
        gatedFindings,
      };
    }
  }

  return { exitCode: reviewExitCodes.passed, reason: "passed" };
};
