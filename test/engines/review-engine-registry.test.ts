import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Layer from "effect/Layer";
import * as CommandRunner from "../../src/platform/command-runner";
import * as ScratchDirectory from "../../src/platform/scratch-directory";
import {
  make,
  reviewEngineImplementations,
  ReviewEngineNotConfiguredError,
  ReviewSelectionUnsupportedError,
  ReviewEngineRegistry,
  layer,
} from "../../src/engines/review-engine-registry";

test("registry metadata describes only the available implementations", () => {
  // The table is the single source of engine metadata, including the model
  // policy that used to live in a parallel switch.
  expect(
    reviewEngineImplementations.map((
      { acquire: _acquire, ...metadata },
    ) => metadata),
  ).toEqual([
    {
      engine: "fake",
      provider: "fake",
      defaultModel: "fake-reviewer-v1",
      transport: "local",
      acceptsAnyModel: false,
    },
    {
      engine: "codex-cli",
      provider: "openai",
      defaultModel: "default",
      transport: "cloud",
      acceptsAnyModel: true,
    },
  ]);
  expect(
    reviewEngineImplementations.every(
      (implementation) => typeof implementation.acquire === "function",
    ),
  ).toBe(true);
});

test("registry refuses to fall back to the fake engine", async () => {
  const error = await make().resolve({}).pipe(Effect.flip, Effect.runPromise);

  expect(error).toBeInstanceOf(ReviewEngineNotConfiguredError);
});

test("registry resolves the deterministic fake defaults when selected", async () => {
  const resolved = await make().resolve({ engine: "fake" }).pipe(
    Effect.runPromise,
  );

  expect(resolved.engineId).toBe("fake");
  expect(resolved.provider).toBe("fake");
  expect(resolved.model).toBe("fake-reviewer-v1");
  expect(resolved.transport).toBe("local");
});

test("registry resolves the Codex default and explicit models", async () => {
  for (const model of [undefined, "gpt-example"]) {
    const selection = model === undefined ? {} : { model };
    const resolved = await make().resolve({
      engine: "codex-cli",
      ...selection,
    }).pipe(Effect.runPromise);

    expect(resolved.provider).toBe("openai");
    expect(resolved.model).toBe(model ?? "default");
    expect(resolved.transport).toBe("cloud");
  }
});

test("registry rejects unsupported combinations with current capabilities", async () => {
  const error = await make().resolve({
    engine: "fake",
    provider: "openai",
  }).pipe(Effect.flip, Effect.runPromise);

  expect(error).toEqual(
    new ReviewSelectionUnsupportedError({
      engine: "fake",
      provider: "openai",
      supportedSelections: [
        "engine=fake, provider=fake, model=fake-reviewer-v1",
        "engine=codex-cli, provider=openai, model=default",
      ],
    }),
  );
});

test("registry rejects the retired API engine even with a model", async () => {
  const error = await make().resolve({
    engine: "openai",
    model: "gpt-example",
  }).pipe(Effect.flip, Effect.runPromise);

  expect(error).toBeInstanceOf(ReviewSelectionUnsupportedError);
});

test("live registry layer constructs the Codex engine offline", async () => {
  const resolved = await Effect.gen(function* () {
    const registry = yield* ReviewEngineRegistry;
    return yield* registry.resolve({
      engine: "codex-cli",
    });
  }).pipe(
    Effect.provide(
      layer.pipe(
        Layer.provide(
          Layer.mergeAll(CommandRunner.layer, ScratchDirectory.layer).pipe(
            Layer.provide(BunServices.layer),
          ),
        ),
      ),
    ),
    Effect.runPromise,
  );

  const engine = await resolved.acquire.pipe(Effect.runPromise);

  expect(engine.transport).toBe("cloud");
});
