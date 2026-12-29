import * as Schema from "effect/Schema";
import {
  DroppedFindingSchema,
  type DroppedFinding,
  type ReviewFindingV2,
  ReviewFindingV2Schema,
} from "./finding";
import {
  BinarySkippedFileCoverageSchema,
  DiffTooLargeSkippedFileCoverageSchema,
  isIncompleteFile,
  RequestBudgetSkippedFileCoverageSchema,
  type ReviewFileCoverage,
  ReviewedFileCoverageSchema,
  TruncatedFileCoverageSchema,
  UnsupportedDiffSkippedFileCoverageSchema,
} from "./review-file";
import {
  type ReviewRedactionSummaryV1,
  ReviewRedactionSummaryV1Schema,
  validateReviewRedactionSummary,
} from "./redaction";
import { ReviewScopeSchema } from "./scope";
import { ReviewAllowedPrivacyDecisionSchema } from "./privacy";
import {
  NonNegativeIntegerSchema,
  PositiveIntegerSchema,
} from "../shared/schema-primitives";

const ReviewCoverageV4Schema = Schema.Struct({
  schemaVersion: Schema.Literal(4),
  complete: Schema.Boolean,
  overlaidPaths: Schema.optionalKey(Schema.Array(Schema.String)),
  files: Schema.Array(
    Schema.Union([
      ReviewedFileCoverageSchema,
      TruncatedFileCoverageSchema,
      RequestBudgetSkippedFileCoverageSchema,
      BinarySkippedFileCoverageSchema,
      DiffTooLargeSkippedFileCoverageSchema,
      UnsupportedDiffSkippedFileCoverageSchema,
    ]),
  ),
});

const ReviewBudgetEstimateV1Schema = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  unit: Schema.Literal("tokens"),
  maxTokens: NonNegativeIntegerSchema,
  fixedRequestOverheadTokens: NonNegativeIntegerSchema,
  outputReserveTokens: NonNegativeIntegerSchema,
  selectedRequestTokens: NonNegativeIntegerSchema,
  totalReservedTokens: NonNegativeIntegerSchema,
  fitsBudget: Schema.Boolean,
});

export const ReviewVerdictSchema = Schema.Literals([
  "no-issues",
  "issues-found",
  "incomplete",
]);

/** Only `standard` is produced today; the others belong to later tiers. */
export const ReviewTierSchema = Schema.Literals(["quick", "standard", "deep"]);

export const ReviewCountsSchema = Schema.Struct({
  important: NonNegativeIntegerSchema,
  nit: NonNegativeIntegerSchema,
  preExisting: NonNegativeIntegerSchema,
  dismissed: NonNegativeIntegerSchema,
});

/**
 * The machine contract an AI factory branches on. Adding an optional key does
 * not change `schemaVersion`; changing or removing a field does.
 */
export const ReviewReportV9Schema = Schema.Struct({
  schemaVersion: Schema.Literal(9),
  verdict: ReviewVerdictSchema,
  tier: ReviewTierSchema,
  /** Whether the result may be used as evidence that the work is done. */
  final: Schema.Boolean,
  round: PositiveIntegerSchema,
  /** The round limit was reached with unresolved findings: stop and ask a person. */
  roundLimitReached: Schema.Boolean,
  counts: ReviewCountsSchema,
  findings: Schema.Array(ReviewFindingV2Schema),
  dropped: Schema.Array(DroppedFindingSchema),
  scope: ReviewScopeSchema,
  privacy: ReviewAllowedPrivacyDecisionSchema,
  coverage: ReviewCoverageV4Schema,
  budget: ReviewBudgetEstimateV1Schema,
  redaction: ReviewRedactionSummaryV1Schema,
});

export type ReviewVerdict = typeof ReviewVerdictSchema.Type;
export type ReviewCounts = typeof ReviewCountsSchema.Type;
export type ReviewReportV9 = typeof ReviewReportV9Schema.Type;
export type ReviewReport = ReviewReportV9;

export const isCoverageComplete = (
  files: ReadonlyArray<ReviewFileCoverage>,
  overlaidPaths: ReadonlyArray<string> | undefined,
  redaction: ReviewRedactionSummaryV1,
): boolean =>
  !files.some(isIncompleteFile) && !overlaidPaths?.length &&
  !redaction.reasons.some(({ reason }) => reason === "private-key");

export const countFindings = (
  findings: ReadonlyArray<ReviewFindingV2>,
): ReviewCounts => {
  const active = findings.filter((finding) => finding.status !== "dismissed");

  return {
    important: active.filter((finding) => finding.severity === "important")
      .length,
    nit: active.filter((finding) => finding.severity === "nit").length,
    preExisting: active.filter((finding) => finding.severity === "pre-existing")
      .length,
    dismissed: findings.length - active.length,
  };
};

/**
 * An incomplete review never reports a pass. Otherwise any finding that was
 * not dismissed, including a pre-existing one, means issues were found.
 */
export const deriveVerdict = (
  coverageComplete: boolean,
  findings: ReadonlyArray<ReviewFindingV2>,
  dropped: ReadonlyArray<DroppedFinding>,
): ReviewVerdict => {
  if (!coverageComplete || dropped.some((item) => item.reason === "unanchored")) {
    return "incomplete";
  }

  return findings.some((finding) => finding.status !== "dismissed")
    ? "issues-found"
    : "no-issues";
};

const invalidReviewReport = (reason: string): never => {
  throw new Error(`Invalid review report: ${reason}`);
};

const validateReportContents = (report: ReviewReportV9): ReviewReportV9 => {
  const coverageComplete = isCoverageComplete(
    report.coverage.files, report.coverage.overlaidPaths, report.redaction,
  );
  if (report.coverage.complete !== coverageComplete) {
    return invalidReviewReport("coverage completeness does not match file statuses");
  }

  if (report.verdict !== deriveVerdict(coverageComplete, report.findings, report.dropped)) {
    return invalidReviewReport("verdict does not match coverage and findings");
  }

  const counts = countFindings(report.findings);
  if (
    report.counts.important !== counts.important ||
    report.counts.nit !== counts.nit ||
    report.counts.preExisting !== counts.preExisting ||
    report.counts.dismissed !== counts.dismissed
  ) {
    return invalidReviewReport("counts do not match findings");
  }

  const ids = new Set(report.findings.map((finding) => finding.id));
  const fingerprints = new Set(
    report.findings.map((finding) => finding.fingerprint),
  );
  if (
    ids.size !== report.findings.length ||
    fingerprints.size !== report.findings.length
  ) {
    return invalidReviewReport("finding ids and fingerprints must be unique");
  }

  if (report.findings.some((finding) => finding.startLine > finding.endLine)) {
    return invalidReviewReport("finding line range is reversed");
  }

  const fileIdentities = new Set<string>();
  for (const file of report.coverage.files) {
    const identity = `${file.source}\0${file.path}`;
    if (fileIdentities.has(identity)) {
      return invalidReviewReport("coverage contains a duplicate file identity");
    }
    fileIdentities.add(identity);

    if (
      file.status === "reviewed" &&
      file.selectedHunks !== file.totalHunks
    ) {
      return invalidReviewReport("reviewed file does not include every hunk");
    }

    if (
      file.status === "truncated" &&
      (file.selectedHunks === 0 || file.selectedHunks >= file.totalHunks)
    ) {
      return invalidReviewReport("truncated file has inconsistent hunk counts");
    }
  }

  const budgetValues = [
    report.budget.maxTokens,
    report.budget.fixedRequestOverheadTokens,
    report.budget.outputReserveTokens,
    report.budget.selectedRequestTokens,
    report.budget.totalReservedTokens,
  ];
  if (budgetValues.some((value) => !Number.isSafeInteger(value))) {
    return invalidReviewReport("budget values must be safe integers");
  }

  const totalReservedTokens = report.budget.fixedRequestOverheadTokens +
    report.budget.outputReserveTokens + report.budget.selectedRequestTokens;
  if (
    !Number.isSafeInteger(totalReservedTokens) ||
    report.budget.totalReservedTokens !== totalReservedTokens
  ) {
    return invalidReviewReport("budget total does not match its components");
  }

  if (
    report.budget.fitsBudget !==
      (report.budget.totalReservedTokens <= report.budget.maxTokens)
  ) {
    return invalidReviewReport("budget fit flag does not match the total");
  }

  return report;
};

const validateRedactionSummary = (report: ReviewReportV9): ReviewReportV9 => {
  validateReviewRedactionSummary(
    report.redaction,
    (reason) => invalidReviewReport(`redaction summary ${reason}`),
  );

  return report;
};

export const decodeReviewReportV9 = (input: unknown): ReviewReportV9 =>
  validateRedactionSummary(
    validateReportContents(
      Schema.decodeUnknownSync(ReviewReportV9Schema)(input, {
        onExcessProperty: "error",
      }),
    ),
  );
