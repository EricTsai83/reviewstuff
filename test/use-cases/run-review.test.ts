import { expect, test } from "bun:test";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  ConfigService,
  resolveReviewConfig,
} from "../../src/config/config-service";
import {
  make as fakeReviewEngine,
  ReviewEngine,
  ReviewEngineConfigurationError,
  type ReviewEngineExecution,
  ReviewEngineFailure,
  ReviewEngineTimeoutError,
} from "../../src/engines/review-engine";
import {
  make as makeReviewEngineRegistry,
  ReviewEngineRegistry,
  ReviewSelectionUnsupportedError,
} from "../../src/engines/review-engine-registry";
import { GitService } from "../../src/git/git-service";
import type { ReviewRequestV2 } from "../../src/review/review-request";
import { fallbackReviewRequestEstimator } from "../../src/review/review-budget";
import {
  decideReviewPrivacy,
  previewReviewRequest,
  ReviewCloudPrivacyError,
  ReviewTimeoutError,
  runReview,
} from "../../src/use-cases/run-review";

const repository = { root: "/repo" };
const config = Layer.succeed(ConfigService, {
  load: (_repository, overrides) =>
    Effect.succeed(resolveReviewConfig(undefined, overrides)),
});
const registryWithEngine = (
  engine: ReviewEngine["Service"],
): Layer.Layer<ReviewEngineRegistry> =>
  Layer.succeed(ReviewEngineRegistry, {
    resolve: (selection) =>
      Effect.succeed({
        acquire: Effect.succeed(engine),
        engineId: selection.engine ?? "fake",
        model: selection.model ?? "fake-reviewer-v1",
        provider: selection.provider ?? "fake",
        transport: engine.transport,
      }),
  });
const fakeReviewEngineRegistry = registryWithEngine(fakeReviewEngine);
const services = Layer.merge(config, fakeReviewEngineRegistry);
const resolveScope: GitService["Service"]["resolveScope"] = (_repository, selection) =>
  Effect.succeed({
    baseline: "a".repeat(40),
    scope: selection.kind === "uncommitted"
      ? { kind: "uncommitted" }
      : {
        kind: "branch",
        baseRef: selection.baseRef,
        mergeBase: "a".repeat(40),
        head: "b".repeat(40),
      },
  });
const makeGit = (
  service: Pick<GitService["Service"], "readDiff">,
) =>
  Layer.succeed(GitService, {
    resolveRepository: () => Effect.succeed(repository),
    resolveScope,
    ...service,
  });
const gitTextFile = (
  path: string,
  source: "working-tree" | "untracked",
  patch: string,
) => {
  const header = patch.split("\n", 1)[0] ?? "";

  return {
    kind: "text" as const,
    path,
    source,
    status: source === "untracked" ? "A" as const : "M" as const,
    patch,
    fileHeader: "",
    hunks: patch.length === 0 ? [] : [{
      header,
      oldStartLine: 0,
      oldLineCount: 0,
      newStartLine: 1,
      newLineCount: 1,
      patch,
    }],
  };
};

test("runReview resolves the repository once and shares its context", async () => {
  const selectedRepository = { root: "/selected/repo" };
  let resolvedPath: string | undefined;
  let configRepository: typeof selectedRepository | undefined;
  let diffRepository: typeof selectedRepository | undefined;
  const git = Layer.succeed(GitService, {
    resolveScope,
    resolveRepository: (candidatePath) =>
      Effect.sync(() => {
        resolvedPath = candidatePath;
        return selectedRepository;
      }),
    readDiff: (receivedRepository) =>
      Effect.sync(() => {
        diffRepository = receivedRepository;
        return { files: [] };
      }),
  });
  const selectedConfig = Layer.succeed(ConfigService, {
    load: (receivedRepository, overrides) =>
      Effect.sync(() => {
        configRepository = receivedRepository;
        return resolveReviewConfig(undefined, overrides);
      }),
  });

  await runReview({
    scope: { kind: "uncommitted" },
    repositoryPath: "../selected",
  }).pipe(
    Effect.provide(
      Layer.mergeAll(git, selectedConfig, fakeReviewEngineRegistry),
    ),
    Effect.runPromise,
  );

  expect(resolvedPath).toBe("../selected");
  expect(configRepository).toBe(selectedRepository);
  expect(diffRepository).toBe(selectedRepository);
});

test("runReview rejects unsupported selections before Git work", async () => {
  const git = makeGit({
    readDiff: () => Effect.die("unsupported selections must fail before Git"),
  });

  const error = await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: {
      engine: "unsupported",
    },
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        git,
        config,
        Layer.succeed(ReviewEngineRegistry, makeReviewEngineRegistry()),
      ),
    ),
    Effect.flip,
    Effect.runPromise,
  );

  expect(error).toEqual(
    new ReviewSelectionUnsupportedError({
      engine: "unsupported",
      supportedSelections: [
        "engine=fake, provider=fake, model=fake-reviewer-v1",
        "engine=codex-cli, provider=openai, model=default",
      ],
    }),
  );
});

test("privacy decisions are pure and conservative", () => {
  expect(decideReviewPrivacy("local-only", "local")).toEqual({
    mode: "local-only",
    transport: "local",
    decision: "allowed",
  });
  expect(decideReviewPrivacy("cloud-allowed", "local")).toEqual({
    mode: "cloud-allowed",
    transport: "local",
    decision: "allowed",
  });
  expect(decideReviewPrivacy("cloud-allowed", "cloud")).toEqual({
    mode: "cloud-allowed",
    transport: "cloud",
    decision: "allowed",
  });
  expect(decideReviewPrivacy("local-only", "cloud")).toEqual({
    mode: "local-only",
    transport: "cloud",
    decision: "refused",
  });
});

test("local-only refuses a cloud transport before diff or engine work", async () => {
  let diffCalls = 0;
  let engineCalls = 0;
  const git = makeGit({
    readDiff: () =>
      Effect.sync(() => {
        diffCalls += 1;
        return { files: [] };
      }),
  });
  const engine = registryWithEngine({
    transport: "cloud",
    review: () =>
      Effect.sync(() => {
        engineCalls += 1;
        return [];
      }),
  });

  const error = await runReview({ scope: { kind: "uncommitted" } }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.flip,
    Effect.runPromise,
  );

  expect(error).toEqual(
    new ReviewCloudPrivacyError({
      mode: "local-only",
      transport: "cloud",
    }),
  );
  expect(diffCalls).toBe(0);
  expect(engineCalls).toBe(0);
});

test("cloud-allowed invokes a cloud transport and records the decision", async () => {
  let engineCalls = 0;
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile(
            "src/cloud.ts",
            "working-tree",
            "@@ -0,0 +1 @@\n+export const cloud = true;\n",
          ),
        ],
      }),
  });
  const engine = registryWithEngine({
    transport: "cloud",
    review: () =>
      Effect.sync(() => {
        engineCalls += 1;
        return [];
      }),
  });

  const report = await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: { privacy: "cloud-allowed" },
  }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.runPromise,
  );

  expect(engineCalls).toBe(1);
  expect(report.privacy).toEqual({
    mode: "cloud-allowed",
    transport: "cloud",
    decision: "allowed",
  });
});

test("real registry refuses local-only Codex before engine acquisition", async () => {
  const registry = Layer.succeed(ReviewEngineRegistry, makeReviewEngineRegistry());
  const git = makeGit({
    readDiff: () => Effect.die("privacy must fail before Git"),
  });

  const error = await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: {
      engine: "codex-cli",
      model: "gpt-example",
    },
  }).pipe(
    Effect.provide(Layer.mergeAll(git, config, registry)),
    Effect.flip,
    Effect.runPromise,
  );

  expect(error).toEqual(
    new ReviewCloudPrivacyError({
      mode: "local-only",
      transport: "cloud",
    }),
  );
});

test("preview resolves a Codex request without credentials or cloud authorization", async () => {
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile(
            "src/preview.ts",
            "working-tree",
            "@@ -0,0 +1 @@\n+preview();\n",
          ),
        ],
      }),
  });
  const registry = Layer.succeed(
    ReviewEngineRegistry,
    makeReviewEngineRegistry(),
  );

  const request = await previewReviewRequest({
    scope: { kind: "uncommitted" },
    configOverrides: {
      engine: "codex-cli",
      model: "gpt-example",
    },
  }).pipe(
    Effect.provide(Layer.mergeAll(git, config, registry)),
    Effect.runPromise,
  );

  expect(request.options.model).toBe("gpt-example");
  expect(request.context.files).toHaveLength(1);
});

test("runReview applies the resolved timeout to Git diff work", async () => {
  const git = makeGit({
    readDiff: () => Effect.never,
  });

  const error = await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: { timeoutMs: 1 },
  }).pipe(
    Effect.provide(Layer.merge(git, services)),
    Effect.flip,
    Effect.runPromise,
  );

  expect(error).toEqual(new ReviewTimeoutError({ timeoutMilliseconds: 1 }));
});

test("runReview applies the same resolved timeout to engine work", async () => {
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile(
            "src/example.ts",
            "working-tree",
            "@@ -0,0 +1 @@\n+export const example = true;\n",
          ),
        ],
      }),
  });
  const engine = registryWithEngine({
    transport: "local",
    review: () => Effect.never,
  });

  const error = await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: { timeoutMs: 1 },
  }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.flip,
    Effect.runPromise,
  );

  expect(error).toEqual(new ReviewTimeoutError({ timeoutMilliseconds: 1 }));
});

test("runReview builds the normalized request before invoking the engine", async () => {
  const requestFile = {
    path: "src/example.ts",
    source: "working-tree" as const,
    patch: "@@ -0,0 +1 @@\n+export const example = true;\n",
  };
  const file = gitTextFile(
    requestFile.path,
    requestFile.source,
    requestFile.patch,
  );
  const git = makeGit({
    readDiff: () => Effect.succeed({ files: [file] }),
  });
  let received: ReviewRequestV2 | undefined;
  let receivedExecution: ReviewEngineExecution | undefined;
  const engine = registryWithEngine({
    transport: "local",
    review: (request, execution) =>
      Effect.sync(() => {
        received = request;
        receivedExecution = execution;
        return [];
      }),
  });

  await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: {
      model: "fake-reviewer-v1",
      concurrency: 1,
    },
  }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.runPromise,
  );

  expect(received).toMatchObject({
    schemaVersion: 2,
    context: {
      contentType: "untrusted-repository-data",
      repository: { scope: { kind: "uncommitted" } },
      files: [requestFile],
    },
    options: {
      model: "fake-reviewer-v1",
    },
  });
  expect(receivedExecution).toMatchObject({
    concurrency: 1,
    maxOutputTokens: 16_384,
  });
  // The engine deadline is strictly inside the review deadline so a provider
  // timeout surfaces as an engine error rather than the generic review timeout.
  expect(receivedExecution?.timeoutMilliseconds).toBeLessThan(120_000);
  expect(receivedExecution?.timeoutMilliseconds).toBeGreaterThan(119_000);
});

test("preview returns the exact request without invoking the engine", async () => {
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile(
            "src/preview.ts",
            "working-tree",
            "@@ -0,0 +1 @@\n+const preview = true;\n",
          ),
        ],
      }),
  });
  let engineCalls = 0;
  const received: Array<ReviewRequestV2> = [];
  const engine = registryWithEngine({
    transport: "local",
    review: (request) =>
      Effect.sync(() => {
        engineCalls += 1;
        received.push(request);
        return [];
      }),
  });
  const provided = Layer.mergeAll(git, config, engine);

  const preview = await previewReviewRequest({
    scope: { kind: "uncommitted" },
  }).pipe(
    Effect.provide(provided),
    Effect.runPromise,
  );

  expect(engineCalls).toBe(0);
  expect(preview.context.files.map((file) => file.path)).toEqual([
    "src/preview.ts",
  ]);

  await runReview({ scope: { kind: "uncommitted" } }).pipe(
    Effect.provide(provided),
    Effect.runPromise,
  );

  expect(engineCalls).toBe(1);
  expect(received).toEqual([preview]);
});

test("preview applies the resolved timeout to request preparation", async () => {
  const git = makeGit({
    readDiff: () => Effect.never,
  });

  const error = await previewReviewRequest({
    scope: { kind: "uncommitted" },
    configOverrides: { timeoutMs: 1 },
  }).pipe(
    Effect.provide(Layer.merge(git, services)),
    Effect.flip,
    Effect.runPromise,
  );

  expect(error).toEqual(new ReviewTimeoutError({ timeoutMilliseconds: 1 }));
});

test("runReview sends changed content to the engine exactly as written", async () => {
  const patch = [
    "@@ -0,0 +1,4 @@",
    '+const apiKey = "sk-proj-A1b2C3d4E5f6G7h8I9j0K1l2";',
    "+-----BEGIN PRIVATE KEY-----",
    "+bUY7a1F2S3d4G5h6J7k8L9m0N1p2Q3r4",
    "+-----END PRIVATE KEY-----",
    "",
  ].join("\n");
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [gitTextFile("src/credentials.ts", "working-tree", patch)],
      }),
  });
  let received: ReviewRequestV2 | undefined;
  const engine = registryWithEngine({
    transport: "local",
    review: (request) =>
      Effect.sync(() => {
        received = request;
        return [];
      }),
  });

  const report = await runReview({ scope: { kind: "uncommitted" } }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.runPromise,
  );

  expect(received?.context.files[0]?.patch).toContain(patch);
  expect(report.verdict).toBe("no-issues");
  expect(report.coverage.complete).toBe(true);
});

test("runReview produces deterministic findings from added marker lines", async () => {
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile(
            "src/example.ts",
            "working-tree",
            [
              "@@ -2,2 +2,3 @@",
              " context",
              "+const marker = 'REVIEWSTUFF_FAKE_FINDING';",
              " context",
            ].join("\n"),
          ),
        ],
      }),
  });
  const report = await runReview({ scope: { kind: "uncommitted" } }).pipe(
    Effect.provide(Layer.merge(git, services)),
    Effect.runPromise,
  );

  expect(report).toMatchObject({
    schemaVersion: 10,
    verdict: "issues-found",
    tier: "standard",
    final: true,
    round: 1,
    roundLimitReached: false,
    counts: { important: 1, nit: 0, preExisting: 0, dismissed: 0 },
    dropped: [],
    scope: { kind: "uncommitted" },
    privacy: {
      mode: "local-only",
      transport: "local",
      decision: "allowed",
    },
    coverage: {
      schemaVersion: 4,
      complete: true,
      files: [
        {
          path: "src/example.ts",
          source: "working-tree",
          status: "reviewed",
          selectedHunks: 1,
          totalHunks: 1,
        },
      ],
    },
    findings: [
      {
        id: "f1",
        status: "new",
        severity: "important",
        category: "correctness",
        confidence: 1,
        title: "Remove the fake finding marker",
        body: "Deterministic fake finding marker detected.",
        file: "src/example.ts",
        startLine: 3,
        endLine: 3,
        snippet: "const marker = 'REVIEWSTUFF_FAKE_FINDING';",
      },
    ],
  });
  expect(report.budget).toMatchObject({
    schemaVersion: 1,
    unit: "tokens",
    maxTokens: 128_000,
    outputReserveTokens: 16_384,
    fitsBudget: true,
  });
});

test("fingerprints do not change when the same patch is staged", async () => {
  const review = (source: "untracked" | "working-tree") =>
    runReview({ scope: { kind: "uncommitted" } }).pipe(
      Effect.provide(Layer.merge(
        makeGit({
          readDiff: () =>
            Effect.succeed({
              files: [
                gitTextFile(
                  "src/example.ts",
                  source,
                  "@@ -0,0 +1 @@\n+// REVIEWSTUFF_FAKE_FINDING stable\n",
                ),
              ],
            }),
        }),
        services,
      )),
      Effect.map((report) => report.findings[0]?.fingerprint),
      Effect.runPromise,
    );

  expect(await review("working-tree")).toBe(await review("untracked"));
});

test("a skipped binary file keeps the coverage complete", async () => {
  const report = await runReview({ scope: { kind: "uncommitted" } }).pipe(
    Effect.provide(Layer.merge(
      makeGit({
        readDiff: () =>
          Effect.succeed({
            files: [
              gitTextFile(
                "src/reviewed.ts",
                "working-tree",
                "@@ -0,0 +1 @@\n+export const reviewed = true;\n",
              ),
              {
                kind: "binary" as const,
                path: "assets/image.png",
                source: "untracked" as const,
                status: "A" as const,
              },
            ],
          }),
      }),
      services,
    )),
    Effect.runPromise,
  );

  expect(report.verdict).toBe("no-issues");
  expect(report.coverage).toEqual({
    schemaVersion: 4,
    complete: true,
    files: [
      {
        path: "assets/image.png",
        source: "untracked",
        reason: "binary",
        status: "skipped",
      },
      {
        path: "src/reviewed.ts",
        source: "working-tree",
        status: "reviewed",
        selectedHunks: 1,
        totalHunks: 1,
      },
    ],
  });
});

test("runReview sends only budget-selected hunks and reports the same coverage", async () => {
  const smallHunk = "@@ -0,0 +1 @@\n+small\n";
  const secondSmallHunk = "@@ -2,0 +3 @@\n+second\n";
  const hugeHunk = `@@ -0,0 +1 @@\n+${"x".repeat(2_000)}\n`;
  const partial = gitTextFile(
    "b-partial.ts",
    "working-tree",
    `${smallHunk}${hugeHunk}`,
  );
  partial.hunks = [
    { ...partial.hunks[0]!, patch: smallHunk },
    { ...partial.hunks[0]!, header: hugeHunk.split("\n", 1)[0]!, patch: hugeHunk },
  ];
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile("a-oversized.ts", "working-tree", hugeHunk),
          partial,
          gitTextFile("c-reviewed.ts", "working-tree", secondSmallHunk),
          {
            kind: "binary" as const,
            path: "image.dat",
            source: "untracked" as const,
            status: "A" as const,
          },
        ],
      }),
  });
  let received: ReviewRequestV2 | undefined;
  const engine = registryWithEngine({
    transport: "local",
    review: (request) =>
      Effect.sync(() => {
        received = request;
        return [];
      }),
  });

  const report = await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: {
      requestBudget: {
        maxTokens: 1_800,
        fixedRequestOverheadTokens: 0,
        outputReserveTokens: 100,
      },
    },
  }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.runPromise,
  );

  expect(received?.context.files).toEqual([
    {
      path: "b-partial.ts",
      source: "working-tree",
      patch: smallHunk,
    },
    {
      path: "c-reviewed.ts",
      source: "working-tree",
      patch: secondSmallHunk,
    },
  ]);
  expect(report.verdict).toBe("incomplete");
  expect(report.coverage.complete).toBe(false);
  expect(
    report.coverage.files.map(({ path, status }) => ({ path, status })),
  ).toEqual([
    { path: "a-oversized.ts", status: "skipped" },
    { path: "b-partial.ts", status: "truncated" },
    { path: "c-reviewed.ts", status: "reviewed" },
    { path: "image.dat", status: "skipped" },
  ]);
  expect(new Set(report.coverage.files.map(({ path, source }) =>
    `${source}\0${path}`
  )).size).toBe(4);
  expect(received).toBeDefined();
  const requestTokens = fallbackReviewRequestEstimator.estimate(
    JSON.stringify(received),
  );
  expect(requestTokens + report.budget.outputReserveTokens).toBeLessThanOrEqual(
    report.budget.maxTokens,
  );
  expect(report.budget.selectedRequestTokens).toBe(
    fallbackReviewRequestEstimator.estimate(
      JSON.stringify(received?.context.files),
    ),
  );
  expect(report.budget.totalReservedTokens).toBe(
    report.budget.fixedRequestOverheadTokens +
      report.budget.outputReserveTokens +
      report.budget.selectedRequestTokens,
  );
});

test("runReview skips the engine when no hunk fits the request budget", async () => {
  const hugeHunk = `@@ -0,0 +1 @@\n+${"x".repeat(4_000)}\n`;
  let engineCalls = 0;
  const report = await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: {
      requestBudget: {
        // The request envelope alone estimates at about 1,100 tokens.
        maxTokens: 1_600,
        fixedRequestOverheadTokens: 0,
        outputReserveTokens: 100,
      },
    },
  }).pipe(
    Effect.provide(Layer.mergeAll(
      makeGit({
        readDiff: () =>
          Effect.succeed({
            files: [gitTextFile("oversized.ts", "working-tree", hugeHunk)],
          }),
      }),
      config,
      registryWithEngine({
        transport: "local",
        review: () =>
          Effect.sync(() => {
            engineCalls += 1;
            return [];
          }),
      }),
    )),
    Effect.runPromise,
  );

  expect(engineCalls).toBe(0);
  expect(report.coverage.files).toEqual([{
    path: "oversized.ts",
    source: "working-tree",
    status: "skipped",
    reason: "request-budget",
    selectedHunks: 0,
    totalHunks: 1,
  }]);
  expect(report.budget.fitsBudget).toBe(true);
  expect(report.budget.totalReservedTokens).toBe(
    report.budget.fixedRequestOverheadTokens +
      report.budget.outputReserveTokens +
      report.budget.selectedRequestTokens,
  );
  expect(report.findings).toEqual([]);
});

test("runReview sends metadata-only files to the engine", async () => {
  let engineCalls = 0;
  let received: ReviewRequestV2 | undefined;
  const metadataOnly = gitTextFile("empty.ts", "untracked", "");

  const report = await runReview({ scope: { kind: "uncommitted" } }).pipe(
    Effect.provide(Layer.mergeAll(
      makeGit({
        readDiff: () => Effect.succeed({ files: [metadataOnly] }),
      }),
      config,
      registryWithEngine({
        transport: "local",
        review: (request) =>
          Effect.sync(() => {
            engineCalls += 1;
            received = request;
            return [];
          }),
      }),
    )),
    Effect.runPromise,
  );

  expect(engineCalls).toBe(1);
  expect(received?.context.files).toEqual([{
    path: "empty.ts",
    source: "untracked",
    patch: "",
  }]);
  expect(report.coverage.files).toEqual([{
    path: "empty.ts",
    source: "untracked",
    status: "reviewed",
    selectedHunks: 0,
    totalHunks: 0,
  }]);
  expect(report.findings).toEqual([]);
});

test("runReview propagates typed engine failures", async () => {
  const failure = new ReviewEngineFailure({
    message: "Injected engine failure.",
    cause: undefined,
  });
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile(
            "src/example.ts",
            "working-tree",
            "@@ -0,0 +1 @@\n+export const example = true;\n",
          ),
        ],
      }),
  });
  const engine = registryWithEngine({
    transport: "local",
    review: () => Effect.fail(failure),
  });

  const error = await runReview({ scope: { kind: "uncommitted" } }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.flip,
    Effect.runPromise,
  );

  expect(error).toBe(failure);
});

test("engine deadline calculation uses a monotonic clock", async () => {
  const liveClock = Clock.Clock.pipe(Effect.runSync);
  const monotonicOnlyClock: Clock.Clock = {
    currentTimeMillisUnsafe: () => {
      throw new Error("wall clock must not be read");
    },
    currentTimeMillis: Effect.die("wall clock must not be read"),
    currentTimeNanosUnsafe: () => {
      throw new Error("wall clock must not be read");
    },
    currentTimeNanos: Effect.die("wall clock must not be read"),
    monotonicTimeNanosUnsafe: () => liveClock.monotonicTimeNanosUnsafe(),
    monotonicTimeNanos: liveClock.monotonicTimeNanos,
    sleep: (duration) => liveClock.sleep(duration),
  };
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile("src/a.ts", "working-tree", "@@ -0,0 +1 @@\n+a\n"),
        ],
      }),
  });
  let receivedBudget: number | undefined;
  const engine = registryWithEngine({
    transport: "local",
    review: (_request, execution) =>
      Effect.sync(() => {
        receivedBudget = execution.timeoutMilliseconds;
        return [];
      }),
  });

  await runReview({ scope: { kind: "uncommitted" } }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.provideService(Clock.Clock, monotonicOnlyClock),
    Effect.runPromise,
  );

  expect(receivedBudget).toBeGreaterThan(0);
  expect(receivedBudget).toBeLessThan(120_000);
});

test("an engine timeout is reported as an engine failure, not a review timeout", async () => {
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile("src/slow.ts", "working-tree", "@@ -0,0 +1 @@\n+slow\n"),
        ],
      }),
  });
  let receivedBudget: number | undefined;
  // A provider adapter enforces the budget it is handed; the outer review
  // deadline must not fire first, or this error would be unreachable.
  const engine = registryWithEngine({
    transport: "local",
    review: (_request, execution) =>
      Effect.sync(() => {
        receivedBudget = execution.timeoutMilliseconds;
      }).pipe(
        Effect.andThen(Effect.never),
        Effect.timeoutOrElse({
          duration: execution.timeoutMilliseconds,
          orElse: () =>
            Effect.fail(
              new ReviewEngineTimeoutError({
                provider: "fake",
                timeoutMilliseconds: execution.timeoutMilliseconds,
              }),
            ),
        }),
      ),
  });

  const error = await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: { timeoutMs: 1_000 },
  }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.flip,
    Effect.runPromise,
  );

  expect(error).toBeInstanceOf(ReviewEngineTimeoutError);
  expect(receivedBudget).toBeLessThan(1_000);
});

test("a cloud engine refuses a zero output reserve with the config key", async () => {
  const git = makeGit({
    readDiff: () =>
      Effect.succeed({
        files: [
          gitTextFile("src/a.ts", "working-tree", "@@ -0,0 +1 @@\n+a\n"),
        ],
      }),
  });
  const engine = registryWithEngine({
    transport: "cloud",
    review: () => Effect.succeed([]),
  });

  const error = await runReview({
    scope: { kind: "uncommitted" },
    configOverrides: {
      privacy: "cloud-allowed",
      requestBudget: {
        maxTokens: 128_000,
        fixedRequestOverheadTokens: 0,
        outputReserveTokens: 0,
      },
    },
  }).pipe(
    Effect.provide(Layer.mergeAll(git, config, engine)),
    Effect.flip,
    Effect.runPromise,
  );

  expect(error).toBeInstanceOf(ReviewEngineConfigurationError);
  if (!(error instanceof ReviewEngineConfigurationError)) {
    throw new Error("Expected ReviewEngineConfigurationError");
  }
  expect(error.field).toBe("review.requestBudget.outputReserveTokens");
});
