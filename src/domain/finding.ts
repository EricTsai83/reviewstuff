import * as Schema from "effect/Schema";
import {
  NonEmptyStringSchema,
  PositiveIntegerSchema,
} from "../shared/schema-primitives";

/**
 * `important` blocks "done", `nit` is optional polish, and `pre-existing` was
 * already there before this change and never triggers the gate.
 */
export const FindingSeveritySchema = Schema.Literals([
  "important",
  "nit",
  "pre-existing",
]);

export const FindingCategorySchema = Schema.Literals([
  "correctness",
  "security",
  "performance",
  "maintainability",
  "rule",
]);

/** Decided by comparing rounds; every finding is `new` until rounds exist. */
export const FindingStatusSchema = Schema.Literals([
  "new",
  "open",
  "fixed",
  "dismissed",
]);

export const FindingConfidenceSchema = Schema.Finite.check(
  Schema.isBetween({ minimum: 0, maximum: 1 }),
);

/**
 * What an engine reports. It quotes the code it comments on instead of giving
 * line numbers, because models count lines unreliably; reviewstuff locates the
 * quote in the diff and computes the lines itself.
 */
export const ReviewCandidateFindingSchema = Schema.Struct({
  file: NonEmptyStringSchema,
  snippet: NonEmptyStringSchema,
  title: NonEmptyStringSchema,
  body: NonEmptyStringSchema,
  severity: FindingSeveritySchema,
  category: FindingCategorySchema,
  confidence: FindingConfidenceSchema,
});

export const ReviewFindingV2Schema = Schema.Struct({
  /** Unique within one report, such as `f1`. */
  id: NonEmptyStringSchema,
  /** Stable across rounds: category, file, and the normalized snippet. */
  fingerprint: NonEmptyStringSchema,
  status: FindingStatusSchema,
  severity: FindingSeveritySchema,
  category: FindingCategorySchema,
  confidence: FindingConfidenceSchema,
  title: NonEmptyStringSchema,
  body: NonEmptyStringSchema,
  file: NonEmptyStringSchema,
  startLine: PositiveIntegerSchema,
  endLine: PositiveIntegerSchema,
  snippet: NonEmptyStringSchema,
});

/**
 * A candidate that did not become a finding. `unanchored` means its quoted code
 * could not be located exactly once in the reviewed diff; the other reasons
 * belong to the verification stage.
 */
export const DroppedFindingReasonSchema = Schema.Literals([
  "unanchored",
  "duplicate",
  "not-reproducible",
  "does-not-break-intent",
  "out-of-scope",
  "rule-excluded",
]);

export const DroppedFindingSchema = Schema.Struct({
  title: NonEmptyStringSchema,
  file: NonEmptyStringSchema,
  reason: DroppedFindingReasonSchema,
  detail: NonEmptyStringSchema,
});

export type FindingSeverity = typeof FindingSeveritySchema.Type;
export type FindingCategory = typeof FindingCategorySchema.Type;
export type FindingStatus = typeof FindingStatusSchema.Type;
export type ReviewCandidateFinding = typeof ReviewCandidateFindingSchema.Type;
export type ReviewFindingV2 = typeof ReviewFindingV2Schema.Type;
export type DroppedFinding = typeof DroppedFindingSchema.Type;

export const decodeReviewCandidateFinding = (
  input: unknown,
): ReviewCandidateFinding =>
  Schema.decodeUnknownSync(ReviewCandidateFindingSchema)(input, {
    onExcessProperty: "error",
  });
