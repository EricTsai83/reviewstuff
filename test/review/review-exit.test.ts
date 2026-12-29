import { describe, expect, test } from "bun:test";
import type {
  FindingSeverity,
  ReviewFindingV2,
} from "../../src/domain/finding";
import {
  countFindings,
  decodeReviewReportV9,
  deriveVerdict,
  isCoverageComplete,
  type ReviewReportV9,
} from "../../src/domain/report";
import {
  isIncompleteFile,
  type ReviewFileCoverage,
} from "../../src/domain/review-file";
import { decideReviewExit } from "../../src/review/review-exit";

const fixture = decodeReviewReportV9(
  await Bun.file(
    new URL("../fixtures/reports/review-report-v9.json", import.meta.url),
  ).json(),
);

const reviewed: ReviewFileCoverage = {
  path: "src/current.ts",
  source: "working-tree",
  status: "reviewed",
  selectedHunks: 1,
  totalHunks: 1,
};

const finding = (severity: FindingSeverity, index = 1): ReviewFindingV2 => ({
  id: `f${index}`,
  fingerprint: `${index}`.padStart(16, "0"),
  status: "new",
  severity,
  category: "correctness",
  confidence: 0.9,
  title: "title",
  body: "body",
  file: "src/current.ts",
  startLine: index,
  endLine: index,
  snippet: "code",
});

/** Builds a consistent report so the decision reads real verdicts. */
const report = (
  files: ReadonlyArray<ReviewFileCoverage>,
  findings: ReadonlyArray<ReviewFindingV2> = [],
): ReviewReportV9 => {
  const redaction = { schemaVersion: 1, totalRedactions: 0, reasons: [] } as const;
  const complete = isCoverageComplete(files, undefined, redaction);

  return decodeReviewReportV9({
    ...fixture,
    dropped: [],
    redaction,
    verdict: deriveVerdict(complete, findings, []),
    counts: countFindings(findings),
    findings,
    coverage: { ...fixture.coverage, complete, files },
  });
};

describe("review exit decision", () => {
  test("passes a complete review without a threshold even with findings", () => {
    expect(decideReviewExit(report([reviewed], [finding("important")]), undefined))
      .toEqual({ exitCode: 0, reason: "passed" });
  });

  test.each([
    ["important", "important", 1],
    ["important", "nit", 1],
    ["nit", "nit", 1],
    ["nit", "important", 0],
    ["pre-existing", "nit", 0],
    ["pre-existing", "important", 0],
  ] as const)(
    "a %s finding against --fail-on %s exits %d",
    (severity, failOn, exitCode) => {
      expect(
        decideReviewExit(report([reviewed], [finding(severity)]), failOn)
          .exitCode,
      ).toBe(exitCode);
    },
  );

  test("counts every gated finding", () => {
    expect(
      decideReviewExit(
        report([reviewed], [
          finding("important", 1),
          finding("nit", 2),
          finding("pre-existing", 3),
        ]),
        "nit",
      ),
    ).toEqual({
      exitCode: 1,
      reason: "gated-findings",
      failOn: "nit",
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
      reason: "incomplete-review",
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
      decideReviewExit(
        report([reviewed, oversized], [finding("important")]),
        "important",
      ).exitCode,
    ).toBe(2);
  });

  test("a binary file is a policy exclusion, not an incomplete review", () => {
    const binary: ReviewFileCoverage = {
      path: "image.png",
      source: "untracked",
      status: "skipped",
      reason: "binary",
    };
    const result = report([reviewed, binary]);

    expect(result.verdict).toBe("no-issues");
    expect(result.coverage.complete).toBe(true);
    expect(decideReviewExit(result, undefined).exitCode).toBe(0);
  });

  test.each([
    [{ status: "skipped", reason: "request-budget", selectedHunks: 0, totalHunks: 1 }, true],
    [{ status: "skipped", reason: "diff-too-large", limitBytes: 1 }, true],
    [{ status: "skipped", reason: "unsupported-diff" }, true],
    [{ status: "truncated", reason: "request-budget", selectedHunks: 1, totalHunks: 2 }, true],
    [{ status: "skipped", reason: "binary" }, true],
    [{ status: "reviewed", selectedHunks: 1, totalHunks: 1 }, false],
  ] as const)("classifies %o as incomplete: %p", (shape, expected) => {
    expect(
      isIncompleteFile({ path: "file", source: "working-tree", ...shape }),
    ).toBe(expected);
  });
});

describe("verdict", () => {
  test("private key redaction prevents complete coverage even with every hunk selected", () => {
    expect(isCoverageComplete([reviewed], undefined, {
      schemaVersion: 1,
      totalRedactions: 1,
      reasons: [{ reason: "private-key", count: 1 }],
    })).toBe(false);
  });

  test("duplicate drops preserve the verdict but unresolved locations require review", () => {
    const item = { title: "Check the total", file: "cart.ts", detail: "Repeated quote" };
    expect(deriveVerdict(true, [], [{ ...item, reason: "duplicate" }])).toBe("no-issues");
    expect(deriveVerdict(true, [], [{ ...item, reason: "unanchored" }])).toBe("incomplete");
  });

  test("a pre-existing finding still means issues were found", () => {
    expect(deriveVerdict(true, [finding("pre-existing")], [])).toBe("issues-found");
  });

  test("dismissed findings do not count as issues", () => {
    expect(
      deriveVerdict(true, [{ ...finding("important"), status: "dismissed" }], []),
    ).toBe("no-issues");
  });
});
