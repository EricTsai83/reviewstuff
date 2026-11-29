import type { FindingSeverity } from "../domain/finding";
import type { ReviewReportV7 } from "../domain/report";
import type { ReviewFileCoverage } from "../domain/review-file";

/**
 * The machine contract an AI factory or CI branches on.
 *
 * - `0`: the conclusion is trustworthy and no finding reaches the gate.
 * - `1`: the conclusion is trustworthy and a finding reaches the gate.
 * - `2`: there is no trustworthy conclusion: a file was not reviewed because
 *   of a resource limit, or the command failed or was used incorrectly.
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
    readonly failOn: FindingSeverity;
    readonly gatedFindings: number;
  }
  | {
    readonly exitCode: 2;
    readonly reason: "incomplete-coverage";
    readonly unreviewedFiles: number;
  };

const severityRank: Readonly<Record<FindingSeverity, number>> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

/**
 * A file left out because of a resource limit makes the conclusion
 * untrustworthy. A binary file is a policy exclusion: it was never meant to be
 * reviewed, so it does not.
 */
export const isResourceSkip = (file: ReviewFileCoverage): boolean => {
  switch (file.status) {
    case "reviewed":
      return false;
    case "truncated":
      return true;
    case "skipped":
      return file.reason !== "binary";
  }
};

export const decideReviewExit = (
  report: ReviewReportV7,
  failOn: FindingSeverity | undefined,
): ReviewExitDecision => {
  const unreviewedFiles = report.coverage.files.filter(isResourceSkip).length;
  if (unreviewedFiles > 0) {
    return {
      exitCode: reviewExitCodes.noTrustedConclusion,
      reason: "incomplete-coverage",
      unreviewedFiles,
    };
  }

  if (failOn !== undefined) {
    const threshold = severityRank[failOn];
    const gatedFindings = report.findings.filter(
      (finding) => severityRank[finding.severity] >= threshold,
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
