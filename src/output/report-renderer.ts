import type { ReviewFileCoverage } from "../domain/review-file";
import type { ReviewReportV7 } from "../domain/report";

const terminalControlCharacter = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu;
/**
 * `JSON.stringify` leaves C1 controls, U+2028 and U+2029 as literal characters.
 * They are valid JSON but break line-oriented consumers and JavaScript `eval`
 * of the output, so machine output escapes exactly what the terminal renderer
 * escapes.
 */
const jsonUnsafeCharacter = /[\u007f-\u009f\u2028\u2029]/gu;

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
    return `- ${path} [${source}] — diff output could not be attributed to this file`;
  }

  return `- ${path} [${source}] — diff exceeds the ${file.limitBytes} byte limit`;
};

const renderTruncatedFile = (
  file: Extract<ReviewFileCoverage, { readonly status: "truncated" }>,
): string =>
  `- ${escapeTerminalText(file.path)} [${escapeTerminalText(file.source)}] — ${file.selectedHunks} of ${file.totalHunks} hunks selected (request budget)`;

const renderRedaction = (report: ReviewReportV7): ReadonlyArray<string> => {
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

const renderBudget = (report: ReviewReportV7): string =>
  `Review workload: ${report.workload}. Request budget: ${report.budget.totalReservedTokens} of ${report.budget.maxTokens} tokens reserved (${report.budget.selectedRequestTokens} selected request, ${report.budget.fixedRequestOverheadTokens} fixed overhead, ${report.budget.outputReserveTokens} output reserve).`;

export const renderJsonReport = (report: ReviewReportV7): string =>
  escapeJsonText(JSON.stringify(report, undefined, 2));

export const renderTerminalReport = (report: ReviewReportV7): string => {
  if (report.summary.changedFiles === 0) {
    return ["No changes to review.", "", renderBudget(report)].join("\n");
  }

  const findings = report.findings.map(
    (finding) =>
      `${escapeTerminalText(finding.file)}:${finding.line} [${escapeTerminalText(finding.severity)}/${escapeTerminalText(finding.category)} confidence=${finding.confidence}] ${escapeTerminalText(finding.message)} (${escapeTerminalText(finding.ruleId)})`,
  );

  const reviewSummaryText =
    report.findings.length === 0
      ? `Reviewed ${report.summary.reviewedFiles} changed file(s). No findings.`
      : [
          ...findings,
          "",
          `Found ${report.summary.findings} finding(s) in ${report.summary.reviewedFiles} reviewed file(s).`,
        ].join("\n");

  if (report.coverage.complete) {
    return [
      reviewSummaryText,
      "",
      ...renderRedaction(report),
      renderBudget(report),
    ].join("\n");
  }

  const truncatedFiles = report.coverage.files.filter(
    (
      file,
    ): file is Extract<ReviewFileCoverage, { readonly status: "truncated" }> =>
      file.status === "truncated",
  );
  const skippedFiles = report.coverage.files.filter(
    (
      file,
    ): file is Extract<ReviewFileCoverage, { readonly status: "skipped" }> =>
      file.status === "skipped",
  );

  return [
    reviewSummaryText,
    "",
    `Review coverage incomplete: fully reviewed ${report.summary.reviewedFiles}, truncated ${report.summary.truncatedFiles}, and skipped ${report.summary.skippedFiles} of ${report.summary.changedFiles} changed file(s).`,
    ...(truncatedFiles.length === 0
      ? []
      : ["Truncated file(s):", ...truncatedFiles.map(renderTruncatedFile)]),
    ...(skippedFiles.length === 0 ? [] : ["Skipped file(s):"]),
    ...skippedFiles.map(renderSkippedFile),
    "",
    ...renderRedaction(report),
    renderBudget(report),
  ].join("\n");
};
