import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import {
  ConfigFileParseError,
  ConfigFileReadError,
  ConfigFileSchemaError,
  make,
  resolveReviewConfig,
} from "../../src/config/config-service";
import { defaultRequestBudget } from "../../src/domain/request-budget";

const pathService = Path.Path.pipe(
  Effect.provide(BunServices.layer),
  Effect.runSync,
);
const repository = { root: "/repo" };
const configPath = "/repo/.reviewstuff.yaml";

const loadConfigWith = (
  readFileString: FileSystem.FileSystem["readFileString"],
) =>
  Effect.gen(function* () {
    const configService = yield* make.pipe(
      Effect.provideService(
        FileSystem.FileSystem,
        FileSystem.makeNoop({ readFileString }),
      ),
      Effect.provideService(Path.Path, pathService),
    );

    return yield* configService.load(repository);
  });

const fileSystemError = (
  tag: PlatformError.SystemErrorTag,
): PlatformError.PlatformError =>
  PlatformError.systemError({
    _tag: tag,
    module: "FileSystem",
    method: "readFileString",
    pathOrDescriptor: configPath,
  });

describe("review config loading", () => {
  test("reads .reviewstuff.yaml from the selected repository root", async () => {
    let receivedPath: string | undefined;

    await loadConfigWith((path) => {
      receivedPath = path.toString();
      return Effect.succeed("");
    }).pipe(Effect.runPromise);

    expect(receivedPath).toBe(configPath);
  });

  test.each([
    ["", "blank"],
    ["# repository defaults\n", "comment-only"],
    ["---\n", "document marker only"],
    ["---\n# repository defaults\n", "document marker and comments"],
  ])("uses defaults for blank or comment-only config", async (contents) => {
    const config = await loadConfigWith(() => Effect.succeed(contents)).pipe(
      Effect.runPromise,
    );

    expect(config).toEqual({
      privacy: "local-only",
      timeoutMs: 120_000,
      concurrency: 2,
      requestBudget: defaultRequestBudget,
    });
  });

  test("uses defaults when the config file does not exist", async () => {
    const config = await loadConfigWith(() =>
      Effect.fail(fileSystemError("NotFound"))
    ).pipe(Effect.runPromise);

    expect(config).toEqual({
      privacy: "local-only",
      timeoutMs: 120_000,
      concurrency: 2,
      requestBudget: defaultRequestBudget,
    });
  });

  test("loads and resolves the supported YAML config", async () => {
    const config = await loadConfigWith(() =>
      Effect.succeed(`
review:
  privacy: cloud-allowed
  engine: fake
  provider: fake
  model: fake-reviewer-v1
  timeoutMs: 45000
  concurrency: 3
  requestBudget:
    maxTokens: 64000
    fixedRequestOverheadTokens: 1024
    outputReserveTokens: 8192
`)
    ).pipe(Effect.runPromise);

    expect(config).toEqual({
      privacy: "cloud-allowed",
      engine: "fake",
      provider: "fake",
      model: "fake-reviewer-v1",
      timeoutMs: 45_000,
      concurrency: 3,
      requestBudget: {
        maxTokens: 64_000,
        fixedRequestOverheadTokens: 1_024,
        outputReserveTokens: 8_192,
      },
    });
  });

  test("maps config file read failures precisely", async () => {
    const cause = fileSystemError("PermissionDenied");
    const error = await loadConfigWith(() => Effect.fail(cause)).pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toEqual(
      new ConfigFileReadError({
        path: configPath,
        cause,
      }),
    );
  });

  test("maps invalid YAML to a parse failure with a safe location", async () => {
    const error = await loadConfigWith(() =>
      Effect.succeed("review: [\n  secret-value")
    ).pipe(Effect.flip, Effect.runPromise);

    expect(error).toBeInstanceOf(ConfigFileParseError);
    if (!(error instanceof ConfigFileParseError)) {
      throw new Error("expected ConfigFileParseError");
    }
    expect(error.path).toBe(configPath);
    expect(error.failure).toBe("syntax");
    expect(error.line).toBeGreaterThan(0);
    expect(error.column).toBeGreaterThan(0);
  });

  test.each([
    ["null\n", [], "explicit null root"],
    ["standard\n", [], "scalar root"],
    ["- review\n", [], "sequence root"],
    ["unknown: true\n", [], "unknown root field"],
    ["review:\n  apiKey: secret\n", ["review"], "unknown review field"],
    ["review:\n  preset: quick\n", ["review"], "removed preset field"],
    ["review:\n  workload: light\n", ["review"], "removed workload field"],
    [
      "review:\n  failOn: severe\n",
      ["review", "failOn"],
      "unsupported gate threshold",
    ],
    [
      "review:\n  privacy: implicit\n",
      ["review", "privacy"],
      "unsupported privacy mode",
    ],
    [
      "review:\n  timeoutMs: 0\n",
      ["review", "timeoutMs"],
      "non-positive timeout",
    ],
    [
      "review:\n  concurrency: 1.5\n",
      ["review", "concurrency"],
      "non-integer concurrency",
    ],
    [
      [
        "review:",
        "  requestBudget:",
        "    maxTokens: 128000",
        "    fixedRequestOverheadTokens: -1",
        "    outputReserveTokens: 16384",
        "",
      ].join("\n"),
      ["review", "requestBudget", "fixedRequestOverheadTokens"],
      "negative request budget overhead",
    ],
  ])(
    "maps invalid typed config to a schema failure",
    async (contents, expectedPath) => {
      const error = await loadConfigWith(() =>
        Effect.succeed(contents as string)
      ).pipe(Effect.flip, Effect.runPromise);

      expect(error).toBeInstanceOf(ConfigFileSchemaError);
      if (!(error instanceof ConfigFileSchemaError)) {
        throw new Error("expected ConfigFileSchemaError");
      }
      expect(error.path).toBe(configPath);
      expect(error.fieldPath).toEqual(expectedPath);
      expect(error.constraint.length).toBeGreaterThan(0);
    },
  );

  test("schema error metadata never includes a rejected literal", async () => {
    const rejectedValue = "sk-secret-privacy";
    const error = await loadConfigWith(() =>
      Effect.succeed(`review:\n  privacy: ${rejectedValue}\n`)
    ).pipe(Effect.flip, Effect.runPromise);

    expect(error).toBeInstanceOf(ConfigFileSchemaError);
    if (!(error instanceof ConfigFileSchemaError)) {
      throw new Error("expected ConfigFileSchemaError");
    }
    expect(error.fieldPath).toEqual(["review", "privacy"]);
    expect(error.constraint).toBe("Expected local-only or cloud-allowed.");
    expect(error.constraint).not.toContain(rejectedValue);
  });

  test("reports a missing request-budget key as required", async () => {
    const error = await loadConfigWith(() =>
      Effect.succeed("review:\n  requestBudget:\n    maxTokens: 100\n")
    ).pipe(Effect.flip, Effect.runPromise);

    expect(error).toBeInstanceOf(ConfigFileSchemaError);
    if (!(error instanceof ConfigFileSchemaError)) {
      throw new Error("expected ConfigFileSchemaError");
    }
    expect(error.fieldPath).toEqual([
      "review",
      "requestBudget",
      "fixedRequestOverheadTokens",
    ]);
    expect(error.constraint).toBe("This field is required.");
  });
});

describe("review config resolution", () => {
  test("uses the orthogonal defaults when no config exists", () => {
    expect(resolveReviewConfig(undefined)).toEqual({
      privacy: "local-only",
      timeoutMs: 120_000,
      concurrency: 2,
      requestBudget: defaultRequestBudget,
    });
  });

  test("resolves defaults, config values, then CLI overrides", () => {
    expect(
      resolveReviewConfig(
        {
          review: {
            privacy: "cloud-allowed",
            engine: "config-engine",
            provider: "config-provider",
            model: "config-model",
            timeoutMs: 45_000,
            concurrency: 3,
            failOn: "nit",
          },
        },
        {
          privacy: "local-only",
          engine: "cli-engine",
          model: "cli-model",
          failOn: "important",
        },
      ),
    ).toEqual({
      privacy: "local-only",
      engine: "cli-engine",
      provider: "config-provider",
      model: "cli-model",
      timeoutMs: 45_000,
      concurrency: 3,
      failOn: "important",
      requestBudget: defaultRequestBudget,
    });
  });

  test("an explicit request budget replaces the default", () => {
    const requestBudget = {
      maxTokens: 64_000,
      fixedRequestOverheadTokens: 1_024,
      outputReserveTokens: 4_096,
    };

    expect(resolveReviewConfig({ review: { requestBudget } })).toMatchObject({
      requestBudget,
    });
  });
});
