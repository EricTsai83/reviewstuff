# 032 — Define the review exit-code contract

[← Plan index](./README.md)

**Depends on:** 無未完成的前置 plan；以 `src/domain/report.ts` 與 `src/domain/finding.ts` 的現有 contract 為準。 **Milestone:** M1 本機迴圈。 **Learning:** exit codes as a stable machine contract。

**Working state:** `reviewstuff review` 以固定 exit code 區分「結論可信且沒有達到門檻的 finding」、
「結論可信且 findings 達 gate 門檻」與「沒有可信的結論」，讓 AI 工廠只靠 exit code 就能分支（情境文件 §3.11
「沒人盯的 AI 工廠」、藍圖 §5.6「Gate 政策」）；`--fail-on <severity>` 讓 findings 成為 gate。未指定 `--fail-on`（CLI 或 config）時
維持現行為：findings 不影響 exit code。

**In:** exit-code decision table（success=0、gated findings=1、沒有可信的結論=2）。「沒有可信的結論」包含
execution failure、usage error，以及 coverage 不完整：有檔案因資源限制沒審到（request budget、截斷、檔案過大、無法解析的 diff）時一律回 2，
即使沒設 `--fail-on` 也不能回 0；binary、media 這類政策性排除不算不完整。分類與 025 的 `coverage.complete` 語意一致；
025 之前先以現有 coverage schema 逐一歸類每種 skip，025 只把同一套分類集中成 policy。`--fail-on` flag 與
config 欄位、severity threshold ordering、human/JSON 一致的 exit 行為、documented contract、
移除 engine 的 fake 預設值（`src/engines/review-engine-registry.ts` 的 `selection.engine ?? "fake"`）：沒設定 engine 時回設定錯誤（exit 2），fake 只能用 `--engine fake` 或 config 明確指定，README 範例同步改成真實 engine；
usage-error exit code 驗證：實測 CLI parser 對 unknown flag/invalid value 的 exit code，若為 1
（與 findings gate 相同），必須把 usage error 對應到 2（或其他非 1 的 code）——CI 不能把「打錯
flag」誤判成「有 findings」。
**Out:** CI workflow（039）、finding suppression/
baseline file、把 gate 結果寫進 report schema。

**Schema 決策：** gate 結果不進 `ReviewReport`。exit decision 是 report 加 threshold 的 pure function，
由 command 層計算並在 human 輸出顯示、在 `--json` 以 exit code 表達；report 內容對相同 review 不因
`--fail-on` 而異。`review.failOn` config 欄位與 CLI flag 共用同一套 threshold 驗證。057 會把 exit decision 改為由 report 的 `verdict` 計算，本 plan 先以現有 coverage 與 findings 計算。

**Steps:** 先寫 decision table；severity ordering 重用既有 `FindingSeverity`；gate evaluation 是
report → exit decision 的 pure function；execution failure 從現行 exit 1 遷移到 2，同步更新既有
e2e assertions；terminal render 顯示 gate 結果、JSON path 只以 exit code 表達；per-code compiled binary e2e。

**Accept:** 未設 `--fail-on` 且 coverage 完整時既有行為不變；coverage 不完整時回 2 且有 e2e 佐證；gate 只依賴 report 內容且 deterministic；execution
failure 與 findings gate 不共用同一 code；usage error 不與 findings gate 共用 exit 1，且有 e2e 佐證；
沒設定 engine 的 review 回 2 而不是以 fake engine 回 0，且有 e2e 佐證；human 與 `--json` path 對相同輸入回傳相同 exit code；contract 文件化，039 與 docs plans
沿用而非各自定義。
