import type {
  DroppedFinding,
  ReviewCandidateFinding,
  ReviewFindingV2,
} from "../domain/finding";

export interface NewSideLine {
  readonly line: number;
  readonly text: string;
  /** False for an unchanged context line. */
  readonly added: boolean;
}

/**
 * The new-side lines of each hunk in a unified diff, numbered as in the new
 * file. Context and added lines count; removed lines do not exist on the new
 * side. Each hunk is returned separately because a quote cannot span the gap
 * between two hunks.
 */
export const newSideHunks = (
  patch: string,
): ReadonlyArray<ReadonlyArray<NewSideLine>> => {
  const hunks: Array<Array<NewSideLine>> = [];
  let current: Array<NewSideLine> | undefined;
  let nextLine = 0;

  for (const line of patch.split("\n")) {
    const header = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header !== null) {
      current = [];
      hunks.push(current);
      nextLine = Number(header[1]);
      continue;
    }

    if (current === undefined) {
      continue;
    }

    // Inside a hunk every `+` line is added content, including content that
    // itself starts with `++`.
    if (line.startsWith("+") || line.startsWith(" ")) {
      current.push({
        line: nextLine,
        text: line.slice(1),
        added: line.startsWith("+"),
      });
      nextLine += 1;
      continue;
    }

    if (line.startsWith("-") || line.startsWith("\\")) {
      continue;
    }

    // Any other line belongs to the next record's file header.
    current = undefined;
  }

  return hunks;
};

const normalizeLine = (line: string): string => line.trim().replace(/\s+/g, " ");

/**
 * Indentation and runs of whitespace are ignored, and blank lines around the
 * quote are dropped, so a quote still matches when a model reflows spacing.
 */
const normalizeSnippetLines = (snippet: string): ReadonlyArray<string> => {
  const lines = snippet.split("\n").map(normalizeLine);
  const first = lines.findIndex((line) => line.length > 0);
  if (first === -1) {
    return [];
  }
  let last = lines.length - 1;
  while (lines[last]?.length === 0) {
    last -= 1;
  }

  return lines.slice(first, last + 1);
};

/**
 * Category, file, and the normalized quote: a finding keeps its identity when
 * surrounding code moves, and changes identity when the quoted code changes.
 */
export const findingFingerprint = (
  candidate: Pick<ReviewCandidateFinding, "category" | "file" | "snippet">,
): string =>
  fnv1a64(
    [
      candidate.category,
      candidate.file,
      normalizeSnippetLines(candidate.snippet).join("\n"),
    ].join("\0"),
  );

const fnvOffsetBasis = 0xcbf29ce484222325n;
const fnvPrime = 0x100000001b3n;
const uint64Mask = 0xffffffffffffffffn;

/**
 * 64-bit FNV-1a over UTF-8 bytes. An identity within one branch's review
 * rounds, not a security boundary, so a fast non-cryptographic hash suffices.
 */
const fnv1a64 = (value: string): string => {
  let hash = fnvOffsetBasis;
  for (const byte of new TextEncoder().encode(value)) {
    hash = ((hash ^ BigInt(byte)) * fnvPrime) & uint64Mask;
  }

  return hash.toString(16).padStart(16, "0");
};

type Anchor =
  | { readonly kind: "found"; readonly startLine: number; readonly endLine: number }
  | { readonly kind: "missing" }
  | { readonly kind: "ambiguous"; readonly matches: number };

const locateSnippet = (
  snippet: string,
  hunks: ReadonlyArray<ReadonlyArray<NewSideLine>>,
): Anchor => {
  const wanted = normalizeSnippetLines(snippet);
  if (wanted.length === 0) {
    return { kind: "missing" };
  }

  const matches: Array<{ startLine: number; endLine: number }> = [];
  for (const hunk of hunks) {
    const normalized = hunk.map((line) => normalizeLine(line.text));
    for (let start = 0; start + wanted.length <= hunk.length; start += 1) {
      if (wanted.every((line, offset) => normalized[start + offset] === line)) {
        matches.push({
          startLine: hunk[start]?.line ?? 0,
          endLine: hunk[start + wanted.length - 1]?.line ?? 0,
        });
      }
    }
  }

  const [only] = matches;
  if (matches.length === 1 && only !== undefined) {
    return { kind: "found", ...only };
  }

  return matches.length === 0
    ? { kind: "missing" }
    : { kind: "ambiguous", matches: matches.length };
};

export interface ReviewedPatch {
  readonly path: string;
  readonly patch: string;
}

export interface AnchoredFindings {
  readonly findings: ReadonlyArray<ReviewFindingV2>;
  readonly dropped: ReadonlyArray<DroppedFinding>;
}

const compareFindings = (
  left: Omit<ReviewFindingV2, "id">,
  right: Omit<ReviewFindingV2, "id">,
): number =>
  left.file !== right.file
    ? left.file < right.file ? -1 : 1
    : left.startLine !== right.startLine
    ? left.startLine - right.startLine
    : left.fingerprint < right.fingerprint
    ? -1
    : left.fingerprint > right.fingerprint
    ? 1
    : 0;

/**
 * Turns engine candidates into findings whose lines come from the reviewed
 * diff instead of the model. A candidate whose quote is not found exactly once
 * in the patch sent for its file, or that repeats an earlier fingerprint, is
 * dropped with a reason instead of being silently discarded.
 */
export const anchorFindings = (
  candidates: ReadonlyArray<ReviewCandidateFinding>,
  patches: ReadonlyArray<ReviewedPatch>,
): AnchoredFindings => {
  const hunksByPath = new Map<string, ReadonlyArray<ReadonlyArray<NewSideLine>>>();
  for (const { path, patch } of patches) {
    hunksByPath.set(path, [...(hunksByPath.get(path) ?? []), ...newSideHunks(patch)]);
  }

  const anchored: Array<Omit<ReviewFindingV2, "id">> = [];
  const dropped: Array<DroppedFinding> = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    const hunks = hunksByPath.get(candidate.file);
    const anchor = hunks === undefined
      ? { kind: "missing" as const }
      : locateSnippet(candidate.snippet, hunks);

    if (anchor.kind !== "found") {
      dropped.push({
        title: candidate.title,
        file: candidate.file,
        reason: "unanchored",
        detail: hunks === undefined
          ? "The file was not part of the reviewed diff."
          : anchor.kind === "missing"
          ? "The quoted code does not appear in the reviewed diff."
          : `The quoted code appears ${anchor.matches} times in the reviewed diff.`,
      });
      continue;
    }

    const fingerprint = findingFingerprint(candidate);
    if (seen.has(fingerprint)) {
      dropped.push({
        title: candidate.title,
        file: candidate.file,
        reason: "duplicate",
        detail: "An earlier finding quotes the same code in the same category.",
      });
      continue;
    }
    seen.add(fingerprint);

    anchored.push({
      fingerprint,
      status: "new",
      severity: candidate.severity,
      category: candidate.category,
      confidence: candidate.confidence,
      title: candidate.title,
      body: candidate.body,
      file: candidate.file,
      startLine: anchor.startLine,
      endLine: anchor.endLine,
      snippet: candidate.snippet,
    });
  }

  return {
    findings: anchored
      .sort(compareFindings)
      .map((finding, index) => ({ id: `f${index + 1}`, ...finding })),
    dropped,
  };
};
