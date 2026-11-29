import { describe, expect, test } from "bun:test";
import type { ReviewCandidateFinding } from "../../src/domain/finding";
import {
  anchorFindings,
  findingFingerprint,
  newSideHunks,
} from "../../src/review/finding-anchor";

const patch = [
  "diff --git a/src/cart.ts b/src/cart.ts",
  "--- a/src/cart.ts",
  "+++ b/src/cart.ts",
  "@@ -10,4 +10,5 @@ export function total(cart) {",
  "   let total = 0;",
  "-  for (const item of cart) {",
  "+  for (const item of cart.items) {",
  "+    total += item.price;",
  "   }",
  "   return total;",
  "@@ -40,2 +41,3 @@",
  "   const done = true;",
  "+  return done;",
  "   }",
  "",
].join("\n");

const candidate = (
  overrides: Partial<ReviewCandidateFinding> = {},
): ReviewCandidateFinding => ({
  file: "src/cart.ts",
  snippet: "total += item.price;",
  title: "Skip items without a price",
  body: "An item without a price adds NaN to the total.",
  severity: "important",
  category: "correctness",
  confidence: 0.8,
  ...overrides,
});

const anchor = (candidates: ReadonlyArray<ReviewCandidateFinding>) =>
  anchorFindings(candidates, [{ path: "src/cart.ts", patch }]);

describe("new-side hunks", () => {
  test("numbers context and added lines and skips removed lines", () => {
    expect(newSideHunks(patch)).toEqual([
      [
        { line: 10, text: "  let total = 0;", added: false },
        { line: 11, text: "  for (const item of cart.items) {", added: true },
        { line: 12, text: "    total += item.price;", added: true },
        { line: 13, text: "  }", added: false },
        { line: 14, text: "  return total;", added: false },
      ],
      [
        { line: 41, text: "  const done = true;", added: false },
        { line: 42, text: "  return done;", added: true },
        { line: 43, text: "  }", added: false },
      ],
    ]);
  });
});

describe("finding anchoring", () => {
  test("computes lines from the quote, not from the model", () => {
    const { findings, dropped } = anchor([
      candidate({
        snippet: "for (const item of cart.items) {\n  total += item.price;",
      }),
    ]);

    expect(dropped).toEqual([]);
    expect(findings).toEqual([
      {
        id: "f1",
        fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/u),
        status: "new",
        severity: "important",
        category: "correctness",
        confidence: 0.8,
        title: "Skip items without a price",
        body: "An item without a price adds NaN to the total.",
        file: "src/cart.ts",
        startLine: 11,
        endLine: 12,
        snippet: "for (const item of cart.items) {\n  total += item.price;",
      },
    ]);
  });

  test("ignores indentation, whitespace runs, and surrounding blank lines", () => {
    const { findings } = anchor([
      candidate({ snippet: "\n   total   +=   item.price;  \n\n" }),
    ]);

    expect(findings[0]).toMatchObject({ startLine: 12, endLine: 12 });
  });

  test("a quote may cover unchanged context lines", () => {
    const { findings } = anchor([
      candidate({ snippet: "return total;", severity: "pre-existing" }),
    ]);

    expect(findings[0]).toMatchObject({ startLine: 14, endLine: 14 });
  });

  test("drops a quote that is absent, ambiguous, or in an unreviewed file", () => {
    const { findings, dropped } = anchor([
      candidate({ snippet: "total -= item.price;", title: "Missing" }),
      candidate({ snippet: "}", title: "Ambiguous" }),
      candidate({ file: "src/other.ts", title: "Other file" }),
      // A quote cannot span the gap between two hunks.
      candidate({ snippet: "return total;\nconst done = true;", title: "Gap" }),
    ]);

    expect(findings).toEqual([]);
    expect(dropped).toEqual([
      {
        title: "Missing",
        file: "src/cart.ts",
        reason: "unanchored",
        detail: "The quoted code does not appear in the reviewed diff.",
      },
      {
        title: "Ambiguous",
        file: "src/cart.ts",
        reason: "unanchored",
        detail: "The quoted code appears 2 times in the reviewed diff.",
      },
      {
        title: "Other file",
        file: "src/other.ts",
        reason: "unanchored",
        detail: "The file was not part of the reviewed diff.",
      },
      {
        title: "Gap",
        file: "src/cart.ts",
        reason: "unanchored",
        detail: "The quoted code does not appear in the reviewed diff.",
      },
    ]);
  });

  test("drops a repeat of the same code and category as a duplicate", () => {
    const { findings, dropped } = anchor([
      candidate(),
      candidate({ title: "Same problem, reworded", snippet: "  total += item.price;" }),
    ]);

    expect(findings).toHaveLength(1);
    expect(dropped).toEqual([
      expect.objectContaining({ reason: "duplicate", title: "Same problem, reworded" }),
    ]);
  });

  test("orders findings by file and line and numbers them from f1", () => {
    const { findings } = anchor([
      candidate({ snippet: "return done;", title: "Second" }),
      candidate({ snippet: "let total = 0;", title: "First" }),
    ]);

    expect(findings.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: "f1", title: "First" },
      { id: "f2", title: "Second" },
    ]);
  });
});

describe("finding fingerprint", () => {
  test("is stable across whitespace and changes with category or code", () => {
    const base = candidate();

    expect(findingFingerprint(base)).toBe(
      findingFingerprint({ ...base, snippet: "  total  +=  item.price;\n" }),
    );
    expect(findingFingerprint(base)).not.toBe(
      findingFingerprint({ ...base, category: "performance" }),
    );
    expect(findingFingerprint(base)).not.toBe(
      findingFingerprint({ ...base, snippet: "total -= item.price;" }),
    );
    expect(findingFingerprint(base)).not.toBe(
      findingFingerprint({ ...base, file: "src/other.ts" }),
    );
  });
});
