import { expect, test } from "bun:test";
import type { ReviewFindingV2 } from "../../src/domain/finding";
import {
  decodeReviewReportV9,
  type ReviewReport,
} from "../../src/domain/report";
import type { ReviewFileCoverage } from "../../src/domain/review-file";
import {
  renderJsonReport,
  renderTerminalReport,
} from "../../src/output/report-renderer";

const fixture = decodeReviewReportV9(
  await Bun.file(
    new URL("../fixtures/reports/review-report-v9.json", import.meta.url),
  ).json(),
);

const reviewed = (path: string): ReviewFileCoverage => ({
  path,
  source: "working-tree",
  status: "reviewed",
  selectedHunks: 1,
  totalHunks: 1,
});

const finding = (overrides: Partial<ReviewFindingV2> = {}): ReviewFindingV2 => ({
  id: "f1",
  fingerprint: "0123456789abcdef",
  status: "new",
  severity: "important",
  category: "correctness",
  confidence: 1,
  title: "Reject expired coupons",
  body: "An expired coupon still reduces the total.",
  file: "src/coupon.ts",
  startLine: 42,
  endLine: 47,
  snippet: "if (coupon) {",
  ...overrides,
});

// The renderer trusts the decoded contract, so these reports only set the
// fields each test reads.
const report = (overrides: Partial<ReviewReport> = {}): ReviewReport => ({
  ...fixture,
  verdict: "no-issues",
  counts: { important: 0, nit: 0, preExisting: 0, dismissed: 0 },
  findings: [],
  dropped: [],
  coverage: { schemaVersion: 4, complete: true, files: [reviewed("src/coupon.ts")] },
  redaction: { schemaVersion: 1, totalRedactions: 0, reasons: [] },
  ...overrides,
});

test("terminal reports list findings with computed line ranges and counts", () => {
  const output = renderTerminalReport(report({
    verdict: "issues-found",
    counts: { important: 1, nit: 1, preExisting: 0, dismissed: 0 },
    findings: [
      finding(),
      finding({
        id: "f2",
        fingerprint: "fedcba9876543210",
        severity: "nit",
        category: "maintainability",
        title: "Name the constant",
        startLine: 50,
        endLine: 50,
      }),
    ],
  }));

  expect(output).toContain(
    "- f1 src/coupon.ts:42-47 [important/correctness] Reject expired coupons",
  );
  expect(output).toContain("    An expired coupon still reduces the total.");
  expect(output).toContain(
    "- f2 src/coupon.ts:50 [nit/maintainability] Name the constant",
  );
  expect(output).toContain(
    "Found 2 finding(s) in 1 reviewed file(s): 1 important, 1 nit, 0 pre-existing.",
  );
});

test("terminal reports escape control characters in untrusted fields", () => {
  const output = renderTerminalReport(report({
    verdict: "issues-found",
    counts: { important: 1, nit: 0, preExisting: 0, dismissed: 0 },
    findings: [finding({
      file: "src/unsafe\u001b[31m.ts",
      title: "unsafe\nmessage\u001b]52;c;clipboard\u0007",
      body: "body\u001b[2J",
    })],
    coverage: {
      schemaVersion: 4,
      complete: true,
      files: [reviewed("src/unsafe\u001b[31m.ts")],
    },
  }));

  expect(output).toContain("src/unsafe\\u001b[31m.ts:42-47");
  expect(output).toContain("unsafe\\u000amessage\\u001b]52;c;clipboard\\u0007");
  expect(output).toContain("body\\u001b[2J");
  expect(output).not.toContain("\u001b");
  expect(output).not.toContain("\u0007");
});

test("terminal reports incomplete coverage and every skip reason", () => {
  const output = renderTerminalReport(report({
    verdict: "incomplete",
    coverage: {
      schemaVersion: 4,
      complete: false,
      files: [
        {
          path: "src/partial.ts",
          source: "working-tree",
          status: "truncated",
          reason: "request-budget",
          selectedHunks: 1,
          totalHunks: 2,
        },
        {
          path: "assets/binary\u001b[31m.dat",
          source: "untracked",
          status: "skipped",
          reason: "binary",
        },
        {
          path: "fixtures/large.json",
          source: "working-tree",
          status: "skipped",
          reason: "diff-too-large",
          limitBytes: 4194304,
        },
        {
          path: "src/odd.ts",
          source: "working-tree",
          status: "skipped",
          reason: "unsupported-diff",
        },
        {
          path: "src/budget.ts",
          source: "working-tree",
          status: "skipped",
          reason: "request-budget",
          selectedHunks: 0,
          totalHunks: 3,
        },
      ],
    },
  }));

  expect(output).toContain(
    "Review coverage incomplete: selected all hunks for 0, truncated 1, and skipped 4 of 5 changed file(s).",
  );
  expect(output).toContain(
    "src/partial.ts [working-tree] — 1 of 2 hunks selected (request budget)",
  );
  expect(output).toContain("assets/binary\\u001b[31m.dat [untracked] — binary file");
  expect(output).toContain(
    "fixtures/large.json [working-tree] — diff exceeds the 4194304 byte limit",
  );
  expect(output).toContain(
    "src/odd.ts [working-tree] — unsupported diff or binary type change",
  );
  expect(output).toContain(
    "src/budget.ts [working-tree] — 0 of 3 hunks selected (request budget)",
  );
  expect(output).not.toContain("\u001b");
  expect(output).toContain("Request budget: 5632 of 64000 tokens reserved");
});

test("a skipped binary file is listed without calling the review incomplete", () => {
  const output = renderTerminalReport(report({
    coverage: {
      schemaVersion: 4,
      complete: true,
      files: [
        reviewed("src/coupon.ts"),
        { path: "image.png", source: "untracked", status: "skipped", reason: "binary" },
      ],
    },
  }));

  expect(output).toContain("Reviewed 1 changed file(s). No findings.");
  expect(output).toContain("image.png [untracked] — binary file");
  expect(output).not.toContain("incomplete");
});

test("terminal reports list dropped candidates with their reason", () => {
  const output = renderTerminalReport(report({
    dropped: [{
      title: "Guard the null response",
      file: "src/api.ts",
      reason: "unanchored",
      detail: "The quoted code does not appear in the reviewed diff.",
    }],
  }));

  expect(output).toContain("Dropped 1 candidate finding(s):");
  expect(output).toContain(
    "- src/api.ts — Guard the null response (unanchored: The quoted code does not appear in the reviewed diff.)",
  );
});

test("terminal reports state redaction only when the payload carried it", () => {
  expect(renderTerminalReport(report())).not.toContain("Redacted");
  expect(
    renderTerminalReport(report({
      redaction: {
        schemaVersion: 1,
        totalRedactions: 2,
        reasons: [{ reason: "api-key", count: 2 }],
      },
    })),
  ).toContain("Redacted 2 secret(s) before sending: api-key 2.");
});

test("a review without changes says so", () => {
  expect(
    renderTerminalReport(report({
      coverage: { schemaVersion: 4, complete: true, files: [] },
    })),
  ).toStartWith("No changes to review.");
});

test("direction controls are escaped without changing decoded paths", () => {
  const file = "src/\u202etotal\u2069.ts";
  const value = report({ findings: [finding({ file })] });
  expect(renderTerminalReport(value)).toContain("src/\\u202etotal\\u2069.ts");
  const json = renderJsonReport(value);
  expect(json).toContain("src/\\u202etotal\\u2069.ts");
  expect(JSON.parse(json).findings[0].file).toBe(file);
});

test("machine output escapes what the terminal renderer escapes", () => {
  const unsafe = report({
    verdict: "issues-found",
    counts: { important: 1, nit: 0, preExisting: 0, dismissed: 0 },
    // C1 control, line separator, and paragraph separator: valid JSON string
    // characters that break line-oriented consumers if emitted literally.
    findings: [finding({ body: "next\u0085line break end" })],
  });

  const json = renderJsonReport(unsafe);

  expect(json).not.toContain("\u0085");
  expect(json).not.toContain(" ");
  expect(json).not.toContain(" ");
  expect(json).toContain("next\\u0085line\\u2028break\\u2029end");
  expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(unsafe)));
});
