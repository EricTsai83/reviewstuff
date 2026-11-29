import * as Schema from "effect/Schema";
import { NonEmptyStringSchema } from "../shared/schema-primitives";

const GitObjectIdSchema = Schema.String.check(
  Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u),
);

/**
 * What a review covers. Both scopes review up to the working tree, including
 * untracked files; they differ only in the old side of the diff.
 *
 * - `uncommitted`: changes since `HEAD`.
 * - `branch`: every change since the merge base with `baseRef`, including the
 *   branch's commits, so a loop that commits between rounds still sees them.
 */
export const ReviewScopeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("uncommitted") }),
  Schema.Struct({
    kind: Schema.Literal("branch"),
    /** As the user typed it; for display only. */
    baseRef: NonEmptyStringSchema,
    /** Resolved, so the range can be reproduced. */
    mergeBase: GitObjectIdSchema,
    head: GitObjectIdSchema,
  }),
]);

export type ReviewScope = typeof ReviewScopeSchema.Type;

/** The scope as requested, before Git resolves the branch endpoints. */
export type ReviewScopeSelection =
  | { readonly kind: "uncommitted" }
  | { readonly kind: "branch"; readonly baseRef: string };

export const uncommittedScope: ReviewScope = { kind: "uncommitted" };
