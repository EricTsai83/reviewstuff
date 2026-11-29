import { expect, test } from "bun:test";
import { decodeReviewCandidateFinding } from "../../src/domain/finding";
import { decodeReviewReportV9 } from "../../src/domain/report";

const readFixture = async (name: string): Promise<unknown> =>
  JSON.parse(
    await Bun.file(
      `${import.meta.dir}/../fixtures/reports/${name}`,
    ).text(),
  );

const fixtureReport = async () =>
  decodeReviewReportV9(await readFixture("review-report-v9.json"));

test("current report fixture passes the strict v9 decode boundary", async () => {
  const fixture = await readFixture("review-report-v9.json");

  expect(JSON.stringify(decodeReviewReportV9(fixture))).toBe(
    JSON.stringify(fixture),
  );
});

test("v9 rejects a redaction summary that contradicts its reasons", async () => {
  const report = await fixtureReport();

  expect(() =>
    decodeReviewReportV9({
      ...report,
      redaction: { ...report.redaction, totalRedactions: 99 },
    })
  ).toThrow("redaction summary total does not match reasons");
});

test("v9 rejects contradictory verdicts, counts, and identities", async () => {
  const report = await fixtureReport();
  const [first, second] = report.findings;
  if (first === undefined || second === undefined) {
    throw new Error("Expected the v9 fixture to contain two findings");
  }

  const invalidReports: ReadonlyArray<unknown> = [
    // The fixture truncates a file, so only "incomplete" is consistent.
    { ...report, verdict: "issues-found" },
    { ...report, coverage: { ...report.coverage, complete: true } },
    { ...report, counts: { ...report.counts, important: 0 } },
    { ...report, findings: [first, { ...second, id: first.id }] },
    {
      ...report,
      findings: [first, { ...second, fingerprint: first.fingerprint }],
    },
    { ...report, findings: [{ ...first, startLine: 10, endLine: 9 }, second] },
    { ...report, budget: { ...report.budget, totalReservedTokens: 0 } },
  ];

  for (const invalidReport of invalidReports) {
    expect(() => decodeReviewReportV9(invalidReport)).toThrow(
      "Invalid review report",
    );
  }
});

test("v9 rejects removed and unknown fields", async () => {
  const report = await fixtureReport();

  for (const extra of [
    { workload: "standard" },
    { privacyEvidence: "recorded" },
    { summary: {} },
  ]) {
    expect(() => decodeReviewReportV9({ ...report, ...extra })).toThrow();
  }
  expect(() => decodeReviewReportV9({ ...report, tier: "thorough" })).toThrow();
  expect(() =>
    decodeReviewReportV9({
      ...report,
      privacy: { ...report.privacy, decision: "refused" },
    })
  ).toThrow();
});

test("other report versions are refused instead of guessed", async () => {
  const report = await fixtureReport();

  for (const schemaVersion of [8, 10]) {
    expect(() => decodeReviewReportV9({ ...report, schemaVersion })).toThrow();
  }
});

test.each([
  ["unknown severity", { severity: "medium" }],
  ["unknown category", { category: "provider-special" }],
  ["confidence above one", { confidence: 1.01 }],
  ["empty snippet", { snippet: "" }],
  ["a model-supplied line number", { line: 3 }],
])("candidate finding rejects %s", (_name, override) => {
  const candidate: Record<string, unknown> = {
    file: "src/example.ts",
    snippet: "return total;",
    title: "Return the discounted total",
    body: "The discount is computed but never returned.",
    severity: "important",
    category: "correctness",
    confidence: 1,
    ...override,
  };

  expect(() => decodeReviewCandidateFinding(candidate)).toThrow();
});
