import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import type { ReviewCandidateFinding } from "../../src/domain/finding";
import {
  layer,
  ReviewEngine,
} from "../../src/engines/review-engine";
import {
  buildReviewRequestV2,
  type ReviewRequestFileV2,
  type ReviewRequestV2,
} from "../../src/review/review-request";

const buildRequest = (
  files: ReadonlyArray<ReviewRequestFileV2>,
): ReviewRequestV2 =>
  buildReviewRequestV2({
    repository: { scope: { kind: "uncommitted" } },
    config: {
      model: "fake-reviewer-v1",
    },
    files,
  });

const review = (request: ReviewRequestV2, concurrency = 1) =>
  ReviewEngine.pipe(
    Effect.flatMap((engine) =>
      engine.review(request, {
        concurrency,
        timeoutMilliseconds: 30_000,
        maxOutputTokens: 16_384,
      })
    ),
    Effect.provide(layer),
    Effect.runPromise,
  );

test("fake ReviewEngine produces deterministic findings from added marker lines", async () => {
  const request = buildRequest([
    {
      path: "src/example.ts",
      source: "working-tree",
      patch: [
        "@@ -2,2 +2,3 @@",
        " context",
        "+const marker = 'REVIEWSTUFF_FAKE_FINDING';",
        " context",
      ].join("\n"),
    },
  ]);
  const expected: ReadonlyArray<ReviewCandidateFinding> = [
    {
      file: "src/example.ts",
      snippet: "const marker = 'REVIEWSTUFF_FAKE_FINDING';",
      title: "Remove the fake finding marker",
      body: "Deterministic fake finding marker detected.",
      severity: "important",
      category: "correctness",
      confidence: 1,
    },
  ];

  expect(await review(request)).toEqual(expected);
  expect(await review(request)).toEqual(expected);
});

test("fake ReviewEngine counts added lines whose content starts with ++", async () => {
  const findings = await review(buildRequest([
    {
      path: "src/example.c",
      source: "working-tree",
      patch: [
        "diff --git a/src/example.c b/src/example.c",
        "--- a/src/example.c",
        "+++ b/src/example.c",
        "@@ -1,2 +1,4 @@",
        " int i = 0;",
        "+++i;",
        "+--i;",
        "+// REVIEWSTUFF_FAKE_FINDING",
        " return i;",
      ].join("\n"),
    },
  ]));

  expect(findings.map((finding) => finding.snippet)).toEqual([
    "// REVIEWSTUFF_FAKE_FINDING",
  ]);
});

test("fake ReviewEngine ignores markers outside added lines", async () => {
  expect(
    await review(buildRequest([
      {
        path: "src/example.ts",
        source: "working-tree",
        patch: [
          "@@ -1,2 +1,2 @@",
          "-// REVIEWSTUFF_FAKE_FINDING removed",
          " // REVIEWSTUFF_FAKE_FINDING context",
        ].join("\n"),
      },
    ])),
  ).toEqual([]);
});

test("fake ReviewEngine ignores markers outside a hunk", async () => {
  expect(
    await review(buildRequest([
      {
        path: "src/example.ts",
        source: "working-tree",
        patch: "+// REVIEWSTUFF_FAKE_FINDING missing-hunk",
      },
    ])),
  ).toEqual([]);
});
