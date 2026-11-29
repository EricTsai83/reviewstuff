# 057 — Define the report and finding contract v2

[← Plan index](./README.md)

**Depends on:** 無未完成的前置 plan。exit code 以 `src/review/review-exit.ts` 與 README 的「Exit codes」為準；現有 contract 以 `src/domain/report.ts`、`src/domain/finding.ts`、`src/engines/review-engine.ts`
與 `src/engines/openai-responses-review-engine.ts` 為準。 **Milestone:** M1 本機迴圈。
**Learning:** 一次定義完整的外層契約，讓後續 plan 只填入行為。

**問題：** 現在的 report（`ReviewReportV7`）沒有 `verdict`、`final`、`round` 這些 AI 工廠分支要用的欄位；finding
（`ReviewFindingV1`）只有單一 `line` 與 `message`，行號直接相信模型，也沒有跨輪辨識用的 `fingerprint`。之後的
跨輪狀態（059）、`dismiss`（060）、迴圈 skill（061）都依賴這兩個契約，必須先定案。

**Working state:**

```bash
reviewstuff review --engine fake --json
```

輸出 `ReviewReportV8`：

```json
{
  "schemaVersion": 8,
  "verdict": "issues-found",
  "tier": "standard",
  "final": true,
  "round": 1,
  "roundLimitReached": false,
  "counts": { "important": 1, "nit": 0, "preExisting": 0, "dismissed": 0 },
  "findings": [
    {
      "id": "f1",
      "fingerprint": "…",
      "status": "new",
      "severity": "important",
      "category": "correctness",
      "confidence": 0.8,
      "title": "Reject expired coupons before applying the discount",
      "body": "…",
      "file": "src/billing/coupon.ts",
      "startLine": 42,
      "endLine": 47,
      "snippet": "…"
    }
  ],
  "coverage": { "…": "沿用現有 coverage" }
}
```

**契約（依藍圖 §5.4「Finding schema v2」）：**

- 外層必填：`verdict`（`no-issues` | `issues-found` | `incomplete`）、`tier`（schema 定義 `quick` | `standard` | `deep`，
  本 plan 只產生 `standard`）、`final`、`round`、`roundLimitReached`、`counts`（含 `dismissed`）、`findings`、
  `coverage`、`scope`、`privacy`、`redaction`。
- finding 必填：`id`、`fingerprint`、`status`（`new` | `open` | `fixed` | `dismissed`）、`severity`（`important` | `nit` |
  `pre-existing`）、`category`、`confidence`、`title`、`body`、`file`、`startLine`、`endLine`、`snippet`。
- 藍圖 §5.4 的其他欄位（`intent`、`dropped`、`evidence`、`recommendedTier`、`behavior`、`brief` 等）由提供它們的
  milestone 以 optional key 加入。**新增 optional key 不 bump `schemaVersion`；改變或移除既有欄位才 bump。**
  這條規則寫進 `plans/README.md` 的版本政策。
- `verdict` 的決定：coverage 不完整或 engine 未完成 → `incomplete`；否則有任何非 dismissed 的 finding →
  `issues-found`；否則 `no-issues`。`src/review/review-exit.ts` 的 exit decision 改為由 `verdict` 加 `--fail-on` 門檻計算：
  `incomplete` → `2`。severity 換成 `important`/`nit`/`pre-existing` 後，`--fail-on` 與 `review.failOn` 的值同步改為
  `important` | `nit`（`pre-existing` 永遠不觸發 gate，藍圖 §5.6「Gate 政策」），README 的「Exit codes」一起更新。
- 在 059 之前，`round` 固定為 `1`、`roundLimitReached` 固定為 `false`、所有 finding 的 `status` 為 `new`、
  `counts.dismissed` 為 `0`。

**行號與 fingerprint：** engine 輸出改為 `file`、`snippet`（逐字引用新側程式碼）與 `title`/`body`/`severity`/
`category`/`confidence`；`startLine`/`endLine` 由程式在該檔新側內容比對 `snippet` 算出，不採用模型給的行號。
比對不到或比對到多處時，丟掉該 finding 並記入 report 的計數（不靜默丟棄）。`fingerprint` 是
`category`、`file` 與正規化後 `snippet`（去掉前後空白、合併連續空白）的 hash，是純函式。

**一起刪除的現有程式（同一次 schema bump，避免 report 改兩次）：**

- `workload`（`standard`/`light`）：`--workload`、`--light`、config `review.workload`、
  `src/domain/workload.ts` 的 preset 與 report 的 `workload` 欄位。藍圖已改成 `quick`/`standard`/`deep` 檔位，
  `light` 沒有對應情境。request budget 改為單一預設值，`review.requestBudget` override 保留。
- report 的 `privacyEvidence` 欄位（註解寫明它只保留到這個契約取代 V7 為止）。
- `summary` 改由 `counts` 與 `coverage` 表達，不再重複一份計數；`budget` 只在 human 輸出與
  `--dry-run-request` 顯示，不進 report。實作時若發現呼叫端確實需要，先更新本 plan 再保留。

**In:** `ReviewReportV8`、`ReviewFindingV2` schema、decoder 與 golden fixture；engine 輸出 schema 與 OpenAI engine 的
structured output 及 prompt 同步；fake engine 產生 v2 finding；snippet 比對與 fingerprint 純函式；verdict 計算；
human renderer 改用新欄位；exit decision 改由 verdict 計算、`--fail-on` 改用新的 severity；上述刪除項目。
**Out:** 跨輪狀態與 `status` 的實際計算（059）、`dismiss`（060）、`quick`/`deep` 的行為（M4、M9）、
intent、Verify、規則檔（M3、M4）。

**Steps:** 先寫 schema、fixture 與 snippet 比對、fingerprint、verdict 的純函式測試；再改 engine 輸出 schema 與
OpenAI engine 的 request/decode；接著改 run-review 組 report 與 renderer；最後刪除 workload 與多餘欄位，更新 e2e。

**Accept:** golden fixture 鎖住 `--json` 輸出；行號一律由 snippet 算出，比對失敗的 finding 有計數且有測試；
相同輸入產生相同 fingerprint；coverage 不完整時 `verdict` 為 `incomplete`，exit code 為 `2`；`--workload`、`--light`、
`review.workload` 已移除（舊設定檔出現 `workload` 時是明確的設定錯誤）；`bun run typecheck` 與 `bun test` 通過。
若實作超過兩個 session，拆成「finding v2」與「report 外層」兩個 plan，先更新索引再繼續。
