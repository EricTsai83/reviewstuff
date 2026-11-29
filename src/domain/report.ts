import * as Schema from "effect/Schema";
import { ReviewFindingV1Schema } from "./finding";
import {
  BinarySkippedFileCoverageSchema,
  DiffTooLargeSkippedFileCoverageSchema,
  RequestBudgetSkippedFileCoverageSchema,
  ReviewedFileCoverageSchema,
  TruncatedFileCoverageSchema,
  UnsupportedDiffSkippedFileCoverageSchema,
} from "./review-file";
import {
  ReviewRedactionSummaryV1Schema,
  validateReviewRedactionSummary,
} from "./redaction";
import { ReviewScopeSchema } from "./scope";
import { ReviewAllowedPrivacyDecisionSchema } from "./privacy";
import { ReviewWorkloadSchema } from "./workload";
import { NonNegativeIntegerSchema } from "../shared/schema-primitives";

const ReviewCoverageV3Schema = Schema.Struct({
  schemaVersion: Schema.Literal(3),
  complete: Schema.Boolean,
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

export const ReviewReportSummaryV4Schema = Schema.Struct({
  changedFiles: NonNegativeIntegerSchema,
  reviewedFiles: NonNegativeIntegerSchema,
  truncatedFiles: NonNegativeIntegerSchema,
  skippedFiles: NonNegativeIntegerSchema,
  findings: NonNegativeIntegerSchema,
});

/**
 * Reports are never persisted yet, so every report records its privacy
 * decision during the run. The field stays until the local loop
 * milestone (M1) replaces this schema, so the JSON output does not change
 * twice.
 */
export const ReviewReportPrivacyEvidenceSchema = Schema.Literal("recorded");

export const ReviewReportV7Schema = Schema.Struct({
  schemaVersion: Schema.Literal(7),
  scope: ReviewScopeSchema,
  privacy: ReviewAllowedPrivacyDecisionSchema,
  privacyEvidence: ReviewReportPrivacyEvidenceSchema,
  workload: ReviewWorkloadSchema,
  summary: ReviewReportSummaryV4Schema,
  coverage: ReviewCoverageV3Schema,
  budget: ReviewBudgetEstimateV1Schema,
  redaction: ReviewRedactionSummaryV1Schema,
  findings: Schema.Array(ReviewFindingV1Schema),
});

export type ReviewReportSummaryV4 = typeof ReviewReportSummaryV4Schema.Type;
export type ReviewReportSummary = ReviewReportSummaryV4;
export type ReviewReportPrivacyEvidence =
  typeof ReviewReportPrivacyEvidenceSchema.Type;
export type ReviewReportV7 = typeof ReviewReportV7Schema.Type;
export type ReviewReport = ReviewReportV7;

const invalidReviewReport = (reason: string): never => {
  throw new Error(`Invalid review report: ${reason}`);
};

const validateReportContents = (report: ReviewReportV7): ReviewReportV7 => {
  const reviewedFiles = report.coverage.files.filter(
    (file) => file.status === "reviewed",
  ).length;
  const truncatedFiles = report.coverage.files.filter(
    (file) => file.status === "truncated",
  ).length;
  const skippedFiles = report.coverage.files.filter(
    (file) => file.status === "skipped",
  ).length;

  if (
    report.summary.changedFiles !== report.coverage.files.length ||
    report.summary.reviewedFiles !== reviewedFiles ||
    report.summary.truncatedFiles !== truncatedFiles ||
    report.summary.skippedFiles !== skippedFiles ||
    report.summary.findings !== report.findings.length
  ) {
    return invalidReviewReport("summary counts do not match report contents");
  }

  const coverageComplete = truncatedFiles === 0 && skippedFiles === 0;
  if (report.coverage.complete !== coverageComplete) {
    return invalidReviewReport("coverage completeness does not match file statuses");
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

const validateRedactionSummary = (report: ReviewReportV7): ReviewReportV7 => {
  validateReviewRedactionSummary(
    report.redaction,
    (reason) => invalidReviewReport(`redaction summary ${reason}`),
  );

  return report;
};

export const decodeReviewReportV7 = (input: unknown): ReviewReportV7 =>
  validateRedactionSummary(
    validateReportContents(
      Schema.decodeUnknownSync(ReviewReportV7Schema)(input, {
        onExcessProperty: "error",
      }),
    ),
  );
