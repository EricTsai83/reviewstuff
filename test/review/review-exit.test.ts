import { describe, expect, test } from "bun:test";
import type { FindingSeverity, ReviewFindingV1 } from "../../src/domain/finding";
import { decodeReviewReportV7, type ReviewReportV7 } from "../../src/domain/report";
import type { ReviewFileCoverage } from "../../src/domain/review-file";
import { decideReviewExit, isResourceSkip } from "../../src/review/review-exit";

const fixture = decodeReviewReportV7(
  await Bun.file(
    new URL("../fixtures/reports/review-report-v7.json", import.meta.url),
  ).json(),
);

const reviewed: ReviewFileCoverage = {
  path: "src/current.ts",
  source: "working-tree",
  status: "reviewed",
  selectedHunks: 1,
  totalHunks: 1,
};

const finding = (severity: FindingSeverity): ReviewFindingV1 => ({
  id: `finding-${severity}`,
  ruleId: "test",
  severity,
  category: "correctness",
  confidence: 0.9,
  message: "message",
  file: "src/current.ts",
  line: 1,
});

// The decision reads only coverage files and findings, so the other report
// invariants are not rebuilt here.
const report = (
  files: ReadonlyArray<ReviewFileCoverage>,
  findings: ReadonlyArray<ReviewFindingV1> = [],
): ReviewReportV7 => ({
  ...fixture,
  coverage: { ...fixture.coverage, files },
  findings,
});

describe("review exit decision", () => {
  test("passes a complete review without a threshold even with findings", () => {
    expect(decideReviewExit(report([reviewed], [finding("critical")]), undefined))
      .toEqual({ exitCode: 0, reason: "passed" });
  });

  test.each([
    ["low", "low", 1],
    ["medium", "low", 1],
    ["critical", "high", 1],
    ["high", "high", 1],
    ["medium", "high", 0],
    ["low", "critical", 0],
  ] as const)(
    "a %s finding against --fail-on %s exits %d",
    (severity, failOn, exitCode) => {
      expect(
        decideReviewExit(report([reviewed], [finding(severity)]), failOn)
          .exitCode,
      ).toBe(exitCode);
    },
  );

  test("counts every finding at or above the threshold", () => {
    expect(
      decideReviewExit(
        report([reviewed], [finding("high"), finding("critical"), finding("low")]),
        "high",
      ),
    ).toEqual({
      exitCode: 1,
      reason: "gated-findings",
      failOn: "high",
      gatedFindings: 2,
    });
  });

  test("an incomplete review exits 2 even without a threshold or findings", () => {
    const truncated: ReviewFileCoverage = {
      path: "src/partial.ts",
      source: "working-tree",
      status: "truncated",
      reason: "request-budget",
      selectedHunks: 1,
      totalHunks: 2,
    };

    expect(decideReviewExit(report([reviewed, truncated]), undefined)).toEqual({
      exitCode: 2,
      reason: "incomplete-coverage",
      unreviewedFiles: 1,
    });
  });

  test("incomplete coverage wins over gated findings", () => {
    const oversized: ReviewFileCoverage = {
      path: "huge.txt",
      source: "untracked",
      status: "skipped",
      reason: "diff-too-large",
      limitBytes: 4 * 1024 * 1024,
    };

    expect(
      decideReviewExit(report([reviewed, oversized], [finding("critical")]), "low")
        .exitCode,
    ).toBe(2);
  });

  test("a binary file is a policy exclusion, not an incomplete review", () => {
    const binary: ReviewFileCoverage = {
      path: "image.png",
      source: "untracked",
      status: "skipped",
      reason: "binary",
    };

    expect(decideReviewExit(report([reviewed, binary]), undefined).exitCode)
      .toBe(0);
  });

  test.each([
    [{ status: "skipped", reason: "request-budget", selectedHunks: 0, totalHunks: 1 }, true],
    [{ status: "skipped", reason: "diff-too-large", limitBytes: 1 }, true],
    [{ status: "skipped", reason: "unsupported-diff" }, true],
    [{ status: "truncated", reason: "request-budget", selectedHunks: 1, totalHunks: 2 }, true],
    [{ status: "skipped", reason: "binary" }, false],
    [{ status: "reviewed", selectedHunks: 1, totalHunks: 1 }, false],
  ] as const)("classifies %o as a resource skip: %p", (shape, expected) => {
    expect(
      isResourceSkip({ path: "file", source: "working-tree", ...shape }),
    ).toBe(expected);
  });
});
