# 025 — Centralize file skip policy

[← Plan index](./README.md)

**Depends on:** 無未完成的前置 plan；現有 skip 以 `src/git/git-diff.ts` 與 `src/use-cases/run-review.ts` 的 `buildCoverageFiles` 為準。 **Learning:** observable conservative input policy。

> 排序說明：本 plan 先於 024 執行。central selection policy 與 coverage reason 基礎設施先就位，
> 024 的 `review.exclude` exclusion 直接掛在同一 policy 上，避免 024 先自建一套 exclusion
> 路徑再被本 plan 重構。diff 過大與無法歸屬的 diff 已在 Git 層轉為單檔 skip（`diff-too-large`、`unsupported-diff`），
> 本 plan 只把它們納入同一個 policy 與 coverage 語意。

**Working state:** binary、media、generated、lock、build output 都由單一 selection policy 判斷並回報 stable reason；
不在 Git adapter 或 engine 各自靜默略過。

**In:** hard exclusion vs overridable default、rename/delete location policy、config override、coverage summary。
**Out:** semantic generated detection、provider-specific truncation、language analyzers、size 預檢與
per-file 輸出上限（已實作於 `src/git/git-diff.ts`）。

**Steps:** 將現有 binary、`diff-too-large` 與 `unsupported-diff` 移到 pure selection contract；
hard exclude binary/media；其餘 override 仍受現有 request budget（`src/review/review-budget.ts`）限制；補每個 heuristic fixture 與 boundary test。

**Coverage 語意：** `coverage.complete` 已只描述資源性 skip（`src/domain/review-file.ts` 的 `isResourceSkip`，binary
不算不完整）。本 plan 把新的政策性排除（media hard exclude、generated/lock default exclude、024 的 ignore）歸入同一分類，
並讓 human/JSON 對政策性排除與資源性 skip 各有獨立計數；新增 coverage variant 時依 `plans/README.md` 的版本政策處理。

**Accept:** 每個 scope file 恰有一個 final status；override 不繞過 containment/hard cap；rename/delete 不 crash；
human/JSON/request coverage counts 一致；新的政策性排除不讓 `coverage.complete` 變成 false，且有 fixture。
