import * as Schema from "effect/Schema";
import {
  NonEmptyStringSchema,
  NonNegativeIntegerSchema,
  PositiveIntegerSchema,
} from "../shared/schema-primitives";

/** Where the new side of a file's patch comes from. */
export const ReviewFileSourceSchema = Schema.Literals([
  "working-tree",
  "untracked",
]);

export type ReviewFileSource = typeof ReviewFileSourceSchema.Type;

export const ReviewedFileCoverageSchema = Schema.Struct({
  path: NonEmptyStringSchema,
  source: ReviewFileSourceSchema,
  status: Schema.Literal("reviewed"),
  selectedHunks: NonNegativeIntegerSchema,
  totalHunks: NonNegativeIntegerSchema,
});

export const TruncatedFileCoverageSchema = Schema.Struct({
  path: NonEmptyStringSchema,
  source: ReviewFileSourceSchema,
  status: Schema.Literal("truncated"),
  reason: Schema.Literal("request-budget"),
  selectedHunks: NonNegativeIntegerSchema,
  totalHunks: NonNegativeIntegerSchema,
});

export const RequestBudgetSkippedFileCoverageSchema = Schema.Struct({
  path: NonEmptyStringSchema,
  source: ReviewFileSourceSchema,
  status: Schema.Literal("skipped"),
  reason: Schema.Literal("request-budget"),
  selectedHunks: Schema.Literal(0),
  totalHunks: NonNegativeIntegerSchema,
});

export const BinarySkippedFileCoverageSchema = Schema.Struct({
  path: NonEmptyStringSchema,
  source: ReviewFileSourceSchema,
  status: Schema.Literal("skipped"),
  reason: Schema.Literal("binary"),
});

/**
 * Reading the patch stopped at the limit, so the report records only the limit
 * the diff exceeded, not its full size.
 */
export const DiffTooLargeSkippedFileCoverageSchema = Schema.Struct({
  path: NonEmptyStringSchema,
  source: ReviewFileSourceSchema,
  status: Schema.Literal("skipped"),
  reason: Schema.Literal("diff-too-large"),
  limitBytes: PositiveIntegerSchema,
});

export const UnsupportedDiffSkippedFileCoverageSchema = Schema.Struct({
  path: NonEmptyStringSchema,
  source: ReviewFileSourceSchema,
  status: Schema.Literal("skipped"),
  reason: Schema.Literal("unsupported-diff"),
});

export type ReviewedFileCoverage = typeof ReviewedFileCoverageSchema.Type;
export type TruncatedFileCoverage = typeof TruncatedFileCoverageSchema.Type;

export type ReviewFileCoverage =
  | ReviewedFileCoverage
  | TruncatedFileCoverage
  | typeof RequestBudgetSkippedFileCoverageSchema.Type
  | typeof BinarySkippedFileCoverageSchema.Type
  | typeof DiffTooLargeSkippedFileCoverageSchema.Type
  | typeof UnsupportedDiffSkippedFileCoverageSchema.Type;

export interface ReviewFileIdentity {
  readonly path: string;
  readonly source: ReviewFileSource;
}

export const compareReviewFileIdentity = (
  left: ReviewFileIdentity,
  right: ReviewFileIdentity,
): number =>
  left.path < right.path
    ? -1
    : left.path > right.path
    ? 1
    : left.source < right.source
    ? -1
    : left.source > right.source
    ? 1
    : 0;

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
