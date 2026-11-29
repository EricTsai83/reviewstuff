import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { OpenAiStructuredOutput } from "effect/ai";
import {
  type ReviewCandidateFinding,
  ReviewCandidateFindingSchema,
} from "../domain/finding";
import { ReviewEngineInvalidOutputError } from "./review-engine";

const ReviewOutputSchema = Schema.Struct({
  findings: Schema.Array(ReviewCandidateFindingSchema),
});

const reviewOutput = OpenAiStructuredOutput.toCodecOpenAI(ReviewOutputSchema);

/**
 * The strict JSON Schema every engine asks the model to follow. OpenAI
 * structured output and `codex exec --output-schema` accept the same shape.
 */
export const reviewOutputJsonSchema = reviewOutput.jsonSchema;

const decodeReviewOutput = Schema.decodeUnknownEffect(reviewOutput.codec, {
  onExcessProperty: "error",
});

/** Parses the model's final message into candidate findings. */
export const decodeReviewOutputText = (
  provider: string,
  outputText: string,
): Effect.Effect<
  ReadonlyArray<ReviewCandidateFinding>,
  ReviewEngineInvalidOutputError
> =>
  Effect.try({
    try: () => JSON.parse(outputText) as unknown,
    catch: (cause) => cause,
  }).pipe(
    Effect.flatMap(decodeReviewOutput),
    Effect.map((output) => output.findings),
    Effect.mapError((cause) =>
      new ReviewEngineInvalidOutputError({ provider, stage: "findings", cause })
    ),
  );
