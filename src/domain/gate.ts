import * as Schema from "effect/Schema";

/**
 * The lowest severity that makes `review` exit 1. `pre-existing` is not an
 * option: a problem that was already there never blocks this change.
 */
export const ReviewFailOnSchema = Schema.Literals(["important", "nit"]);

export type ReviewFailOn = typeof ReviewFailOnSchema.Type;
