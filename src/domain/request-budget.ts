import * as Schema from "effect/Schema";
import {
  NonNegativeIntegerSchema,
  PositiveIntegerSchema,
} from "../shared/schema-primitives";

export const ReviewRequestBudgetConfigSchema = Schema.Struct({
  maxTokens: PositiveIntegerSchema,
  fixedRequestOverheadTokens: NonNegativeIntegerSchema,
  outputReserveTokens: NonNegativeIntegerSchema,
});

export type ReviewRequestBudgetConfig =
  typeof ReviewRequestBudgetConfigSchema.Type;

export const defaultRequestBudget: ReviewRequestBudgetConfig = {
  maxTokens: 128_000,
  fixedRequestOverheadTokens: 2_048,
  outputReserveTokens: 16_384,
};
