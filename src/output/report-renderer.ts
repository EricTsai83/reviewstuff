import type { ReviewFileCoverage } from "../domain/review-file";
import type { ReviewReportV9 } from "../domain/report";

const terminalControlCharacter = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\p{Bidi_Control}]/gu;
/**
 * `JSON.stringify` leaves C1 controls, U+2028 and U+2029 as literal characters.
 * They are valid JSON but break line-oriented consumers and JavaScript `eval`
 * of the output, so machine output escapes exactly what the terminal renderer
 * escapes.
 */
const jsonUnsafeCharacter = /[\u007f-\u009f\u2028\u2029\p{Bidi_Control}]/gu;

export const escapeJsonText = (value: string): string =>
  value.replace(
    jsonUnsafeCharacter,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

export const escapeTerminalText = (value: string): string =>
  value.replace(
    terminalControlCharacter,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

const renderSkippedFile = (
  file: Extract<ReviewFileCoverage, { readonly status: "skipped" }>,
): string => {
  const path = escapeTerminalText(file.path);
  const source = escapeTerminalText(file.source);

  if (file.reason === "binary") {
    return `- ${path} [${source}] — binary file`;
  }

  if (file.reason === "request-budget") {
    return `- ${path} [${source}] — 0 of ${file.totalHunks} hunks selected (request budget)`;
  }

  if (file.reason === "unsupported-diff") {
    return `- ${path} [${source}] — unsupported diff or binary type change`;
  }

  return `- ${path} [${source}] — diff exceeds the ${file.limitBytes} byte limit`;
};

const renderTruncatedFile = (
  file: Extract<ReviewFileCoverage, { readonly status: "truncated" }>,
): string =>
  `- ${escapeTerminalText(file.path)} [${escapeTerminalText(file.source)}] — ${file.selectedHunks} of ${file.totalHunks} hunks selected (request budget)`;

const renderRedaction = (report: ReviewReportV9): ReadonlyArray<string> => {
  if (report.redaction.totalRedactions === 0) {
    return [];
  }

  const reasons = report.redaction.reasons
    .map((item) => `${item.reason} ${item.count}`)
    .join(", ");

  return [
    `Redacted ${report.redaction.totalRedactions} secret(s) before sending: ${reasons}.`,
  ];
};

const renderBudget = (report: ReviewReportV9): string =>
  `Request budget: ${report.budget.totalReservedTokens} of ${report.budget.maxTokens} tokens reserved (${report.budget.selectedRequestTokens} selected request, ${report.budget.fixedRequestOverheadTokens} fixed overhead, ${report.budget.outputReserveTokens} output reserve).`;

export const renderJsonReport = (report: ReviewReportV9): string =>
  escapeJsonText(JSON.stringify(report, undefined, 2));

const renderFinding = (
  finding: ReviewReportV9["findings"][number],
): ReadonlyArray<string> => {
  const lines = finding.startLine === finding.endLine
    ? `${finding.startLine}`
    : `${finding.startLine}-${finding.endLine}`;

  return [
    `- ${escapeTerminalText(finding.id)} ${escapeTerminalText(finding.file)}:${lines} [${finding.severity}/${finding.category}] ${escapeTerminalText(finding.title)}`,
    `    ${escapeTerminalText(finding.body)}`,
  ];
};

const renderFindingSummary = (report: ReviewReportV9, reviewedFiles: number) => {
  if (report.findings.length === 0) {
    return `Reviewed ${reviewedFiles} changed file(s). No findings.`;
  }

  const { important, nit, preExisting } = report.counts;
  return `Found ${report.findings.length} finding(s) in ${reviewedFiles} reviewed file(s): ${important} important, ${nit} nit, ${preExisting} pre-existing.`;
};

const renderDropped = (report: ReviewReportV9): ReadonlyArray<string> =>
  report.dropped.length === 0 ? [] : [
    "",
    `Dropped ${report.dropped.length} candidate finding(s):`,
    ...report.dropped.map((item) =>
      `- ${escapeTerminalText(item.file)} — ${escapeTerminalText(item.title)} (${item.reason}: ${escapeTerminalText(item.detail)})`
    ),
  ];

/** Only a branch review names its range; an uncommitted review is the default. */
const renderScope = (report: ReviewReportV9): ReadonlyArray<string> =>
  report.scope.kind === "branch"
    ? [
      `Scope: changes since the merge base ${report.scope.mergeBase.slice(0, 12)} with ${escapeTerminalText(report.scope.baseRef)}, through the working tree.`,
    ]
    : [];

export const renderTerminalReport = (report: ReviewReportV9): string => {
  const files = report.coverage.files;
  if (files.length === 0 && report.coverage.complete) {
    return [
      "No changes to review.",
      ...renderScope(report),
      "",
      renderBudget(report),
    ].join("\n");
  }

  const reviewedFiles = files.filter((file) => file.status === "reviewed").length;
  const truncatedFiles = files.filter(
    (
      file,
    ): file is Extract<ReviewFileCoverage, { readonly status: "truncated" }> =>
      file.status === "truncated",
  );
  const skippedFiles = files.filter(
    (
      file,
    ): file is Extract<ReviewFileCoverage, { readonly status: "skipped" }> =>
      file.status === "skipped",
  );

  return [
    ...report.findings.flatMap(renderFinding),
    ...(report.findings.length === 0 ? [] : [""]),
    renderFindingSummary(report, reviewedFiles),
    ...renderScope(report),
    ...renderDropped(report),
    ...(report.dropped.some((item) => item.reason === "unanchored")
      ? ["Review incomplete because a finding could not be located uniquely."]
      : []),
    ...(report.coverage.overlaidPaths ?? []).map((path) =>
      `Local changes overlap a committed change in ${escapeTerminalText(path)}. Review a clean checkout to verify the commit.`
    ),
    ...(report.redaction.reasons.some(({ reason }) => reason === "private-key")
      ? ["Private key redaction withheld content. Check the affected changes locally."]
      : []),
    "",
    ...(report.coverage.complete ? [] : [
      `Review coverage incomplete: selected all hunks for ${reviewedFiles}, truncated ${truncatedFiles.length}, and skipped ${skippedFiles.length} of ${files.length} changed file(s).`,
    ]),
    ...(truncatedFiles.length === 0
      ? []
      : ["Truncated file(s):", ...truncatedFiles.map(renderTruncatedFile)]),
    ...(skippedFiles.length === 0
      ? []
      : ["Skipped file(s):", ...skippedFiles.map(renderSkippedFile)]),
    ...(report.coverage.complete && skippedFiles.length === 0 ? [] : [""]),
    ...renderRedaction(report),
    renderBudget(report),
  ].join("\n");
};
