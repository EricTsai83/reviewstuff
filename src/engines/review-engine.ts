import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  decodeReviewCandidateFinding,
  type ReviewCandidateFinding,
} from "../domain/finding";
import { newSideHunks } from "../review/finding-anchor";
import type { ReviewTransport } from "../domain/privacy";
import type {
  ReviewRequestFileV2,
  ReviewRequestV2,
} from "../review/review-request";

export class ReviewEngineFailure extends Data.TaggedError(
  "ReviewEngineFailure",
)<{
  readonly message: string;
  readonly cause: unknown;
}> {}

export class ReviewEngineAuthenticationError extends Data.TaggedError(
  "ReviewEngineAuthenticationError",
)<{
  readonly provider: string;
}> {}

export class ReviewEngineConfigurationError extends Data.TaggedError(
  "ReviewEngineConfigurationError",
)<{
  readonly engine: string;
  readonly field: string;
  readonly message: string;
}> {}

/**
 * A provider response that exceeded the read limit. Only bounded counters are
 * kept: the body itself is never part of the error.
 */
export class ReviewEngineResponseTooLargeError extends Data.TaggedError(
  "ReviewEngineResponseTooLargeError",
)<{
  readonly provider: string;
  readonly maxBytes: number;
  readonly observedBytes: number;
}> {}

export class ReviewEngineTimeoutError extends Data.TaggedError(
  "ReviewEngineTimeoutError",
)<{
  readonly provider: string;
  readonly timeoutMilliseconds: number;
}> {}

export class ReviewEngineEmptyOutputError extends Data.TaggedError(
  "ReviewEngineEmptyOutputError",
)<{
  readonly provider: string;
}> {}

export type ReviewEngineInvalidOutputStage =
  | "response"
  | "message"
  | "findings";

export class ReviewEngineInvalidOutputError extends Data.TaggedError(
  "ReviewEngineInvalidOutputError",
)<{
  readonly provider: string;
  readonly stage: ReviewEngineInvalidOutputStage;
  readonly cause: unknown;
}> {}

export type ReviewEngineError =
  | ReviewEngineFailure
  | ReviewEngineAuthenticationError
  | ReviewEngineConfigurationError
  | ReviewEngineResponseTooLargeError
  | ReviewEngineTimeoutError
  | ReviewEngineEmptyOutputError
  | ReviewEngineInvalidOutputError;

/** Local execution knobs resolved from config; deliberately kept out of the
 * serialized request contract so budgeting measures only reviewable data. */
export interface ReviewEngineExecution {
  readonly concurrency: number;
  readonly timeoutMilliseconds: number;
  readonly maxOutputTokens: number;
}

export class ReviewEngine extends Context.Service<
  ReviewEngine,
  {
    /** Classifies whether invoking this engine keeps repository data on the
     * local machine or sends it to a remote service. */
    readonly transport: ReviewTransport;
    /** Reviews the exact normalized request. Budgeting and truncation are
     * upstream policy decisions; engines must not silently truncate it.
     * Candidates quote code instead of giving lines; reviewstuff anchors them. */
    readonly review: (
      request: ReviewRequestV2,
      execution: ReviewEngineExecution,
    ) => Effect.Effect<ReadonlyArray<ReviewCandidateFinding>, ReviewEngineError>;
  }
>()("reviewstuff/ReviewEngine") {}

const fakeFindingMarker = "REVIEWSTUFF_FAKE_FINDING";

/** Reports every added line that contains the marker, quoting it verbatim. */
const findingsForPatch = (
  file: ReviewRequestFileV2,
): ReadonlyArray<ReviewCandidateFinding> =>
  newSideHunks(file.patch).flatMap((hunk) =>
    hunk
      .filter((line) => line.added && line.text.includes(fakeFindingMarker))
      .map((line) =>
        decodeReviewCandidateFinding({
          file: file.path,
          snippet: line.text,
          title: "Remove the fake finding marker",
          body: "Deterministic fake finding marker detected.",
          severity: "important",
          category: "correctness",
          confidence: 1,
        })
      )
  );

const review = (
  request: ReviewRequestV2,
  execution: ReviewEngineExecution,
): Effect.Effect<ReadonlyArray<ReviewCandidateFinding>, ReviewEngineError> =>
  Effect.forEach(
    request.context.files,
    (file) =>
      Effect.try({
        try: () => findingsForPatch(file),
        catch: (cause) =>
          new ReviewEngineFailure({
            message: "Fake review engine produced an invalid finding.",
            cause,
          }),
      }),
    { concurrency: execution.concurrency },
  ).pipe(Effect.map((fileFindings) => fileFindings.flat()));

export const make: ReviewEngine["Service"] = ReviewEngine.of({
  transport: "local",
  review,
});

export const layer: Layer.Layer<ReviewEngine> = Layer.succeed(
  ReviewEngine,
  make,
);
