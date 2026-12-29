import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ReviewTransport } from "../domain/privacy";
import * as CommandRunner from "../platform/command-runner";
import * as ScratchDirectory from "../platform/scratch-directory";
import {
  codexCliDefaultModel,
  make as makeCodexCliReviewEngine,
} from "./codex-cli-review-engine";
import {
  make as makeFakeReviewEngine,
  ReviewEngine,
} from "./review-engine";

export interface ReviewEngineSelection {
  readonly engine?: string;
  readonly provider?: string;
  readonly model?: string;
}

export interface ResolvedReviewEngine {
  readonly acquire: Effect.Effect<ReviewEngine["Service"]>;
  readonly engineId: string;
  readonly model: string;
  readonly provider: string;
  readonly transport: ReviewTransport;
}

interface ReviewEngineImplementation {
  readonly defaultModel: string;
  readonly engine: string;
  readonly provider: string;
  readonly transport: ReviewTransport;
  /**
   * Whether the entry accepts any model or only its default. Keeping the policy
   * in the table means adding an engine does not mean editing a parallel switch.
   */
  readonly acceptsAnyModel: boolean;
  readonly acquire: (
    options: ReviewEngineRegistryOptions,
    model: string,
  ) => Effect.Effect<ReviewEngine["Service"]>;
}

export const reviewEngineImplementations: ReadonlyArray<
  ReviewEngineImplementation
> = [
  {
    engine: "fake",
    provider: "fake",
    defaultModel: "fake-reviewer-v1",
    transport: "local",
    acceptsAnyModel: false,
    acquire: () => Effect.succeed(makeFakeReviewEngine),
  },
  {
    engine: "codex-cli",
    provider: "openai",
    defaultModel: codexCliDefaultModel,
    transport: "cloud",
    acceptsAnyModel: true,
    acquire: (options, model) =>
      options.codexCli === undefined
        ? Effect.die(new Error("The codex-cli engine needs a command runner."))
        : Effect.succeed(
          makeCodexCliReviewEngine(
            options.codexCli.runner,
            options.codexCli.scratch,
            model,
          ),
        ),
  },
];

const supportedSelections = reviewEngineImplementations.map(
  ({ defaultModel, engine, provider }) =>
    `engine=${engine}, provider=${provider}, model=${defaultModel}`,
);

export class ReviewSelectionUnsupportedError extends Data.TaggedError(
  "ReviewSelectionUnsupportedError",
)<{
  readonly engine?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly supportedSelections: ReadonlyArray<string>;
}> {}

/**
 * No engine was selected. The fake engine reports nothing for real code, so
 * falling back to it would let a misconfigured factory pass every review.
 */
export class ReviewEngineNotConfiguredError extends Data.TaggedError(
  "ReviewEngineNotConfiguredError",
)<{
  readonly supportedSelections: ReadonlyArray<string>;
}> {}

export type ReviewEngineRegistryError =
  | ReviewSelectionUnsupportedError
  | ReviewEngineNotConfiguredError;

export class ReviewEngineRegistry extends Context.Service<
  ReviewEngineRegistry,
  {
    readonly resolve: (
      selection: ReviewEngineSelection,
    ) => Effect.Effect<ResolvedReviewEngine, ReviewEngineRegistryError>;
  }
>()("reviewstuff/ReviewEngineRegistry") {}

export interface ReviewEngineRegistryOptions {
  /** Services the codex-cli engine runs `codex exec` through. */
  readonly codexCli?: {
    readonly runner: CommandRunner.Service;
    readonly scratch: ScratchDirectory.Service;
  };
}

const unsupportedSelection = (
  selection: ReviewEngineSelection,
): ReviewSelectionUnsupportedError =>
  new ReviewSelectionUnsupportedError({
    ...(selection.engine === undefined ? {} : { engine: selection.engine }),
    ...(selection.provider === undefined
      ? {}
      : { provider: selection.provider }),
    ...(selection.model === undefined ? {} : { model: selection.model }),
    supportedSelections,
  });

export const make = (
  options: ReviewEngineRegistryOptions = {},
): ReviewEngineRegistry["Service"] =>
  ReviewEngineRegistry.of({
    resolve: (selection) =>
      Effect.gen(function* () {
        const engineId = selection.engine;
        if (engineId === undefined) {
          return yield* new ReviewEngineNotConfiguredError({
            supportedSelections,
          });
        }
        const implementation = reviewEngineImplementations.find(
          (candidate) => candidate.engine === engineId,
        );

        if (implementation === undefined) {
          return yield* unsupportedSelection(selection);
        }

        const provider = selection.provider ?? implementation.provider;
        const model = selection.model ?? implementation.defaultModel;
        const providerMatches = provider === implementation.provider;
        const modelMatches = implementation.acceptsAnyModel ||
          model === implementation.defaultModel;

        if (!providerMatches || !modelMatches) {
          return yield* unsupportedSelection(selection);
        }

        return {
          acquire: implementation.acquire(options, model),
          engineId,
          model,
          provider,
          transport: implementation.transport,
        };
      }),
  });

const makeLive = Effect.gen(function* () {
  const codexCli = {
    runner: yield* CommandRunner.CommandRunner,
    scratch: yield* ScratchDirectory.ScratchDirectory,
  };

  return make({ codexCli });
});

export const layer: Layer.Layer<
  ReviewEngineRegistry,
  never,
  CommandRunner.CommandRunner | ScratchDirectory.ScratchDirectory
> = Layer.effect(ReviewEngineRegistry, makeLive);
