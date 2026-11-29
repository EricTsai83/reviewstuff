# ReviewStuff implementation plans

這裡只維護尚未完成、可依序執行的一條主線。每個編號各有一份 canonical plan，本文件只負責
共通規則、執行順序、狀態與剩餘 milestone。

## 設計依據與 plan 生命週期

- 所有設計都以當下 codebase、實際需求與測試為依據，選擇當下最合適、簡單的方案。
  舊 plan 的設計決策不構成約束，不為延續過去計畫而保留已不合適的 abstraction 或 contract。
- 未完成 plan 是可修訂的工作假設。開始實作前先核對現有程式、測試與整合邊界；若與 plan
  不符或已有更合適的方案，先更新該 plan 的設計、範圍、驗收條件及相關依賴，再實作。
- 本目錄只保留 `TODO` 與 `IN PROGRESS` 的 plan。完成驗收後，在同一個 change set 刪除
  該 plan 檔案與本文件的索引列，不封存、不建立已完成清單，也不保留歷史 plan 作為設計依據。
- 刪除時同步清理其他 plan、milestone 與文件的引用。已實作的前置能力改指向現有程式、測試
  或仍適用的 reference 文件；`Depends on` 只列尚未完成的前置 plan。
- 需要長期說明的現行行為或使用方式，更新到適當的 `docs/reference`、`docs/system-design`
  或使用文件；只記錄當前實作，不搬移舊 plan 或保留過時設計。文件與實作不符時先查證 codebase，
  再修正文案或計畫。
- 保留未完成 plan 的原編號，不因刪除而重新編號；執行順序以本文件的表格列序為準。

## 執行規則

每次只 implement 一個 plan。開始前讀本文件、當前 plan 與直接相關的現有程式及測試；
`Depends on` 用來確認未完成前置工作，不需載入其他無關 plan。先核對當前 plan 的設計、
`Out of scope` 與 acceptance criteria，開始時標為 `IN PROGRESS`，完成驗收後依生命週期規則刪除。
不要順手建立後續 plan 的 schema、
service skeleton、flag 或空目錄。

一個 plan 必須同時符合：

- 能在 1–2 個 focused sessions 完成。
- 有一個主要學習主題與一個可觀察的 working state。
- 產生可單獨 review、可回退、可測試的 change set。
- 預設用 fake、fixture 或 local temporary repo 驗證；付費 API、Apple identity、release permission
  只能是 opt-in smoke prerequisite。
- 完成後 binary 仍可執行，且不需要後續 plan 才能修復當前 plan 引入的不完整狀態。
- 若實作觸及三個以上 semantic service boundaries，先拆 plan，不以「只是 wiring」為理由合併。

「獨立」在這裡指 change set 自足、驗收不借用未來功能；不是指完全沒有前置依賴。每個 plan
可以依賴 codebase 中已存在且經確認的 contract，但不可依賴後續 plan 才能通過測試或讓 CLI 恢復 working state。

「不建立後續 plan 的 schema」有一個刻意例外：當同一個 machine-owned contract 會被連續數個 plan
各改一次時，第一個 plan 必須一次定義完整的 contract，後續 plan 只填入行為。目前適用的是 057 的
`ReviewReportV8` 與 `ReviewFindingV2`（涵蓋 059–061 用到的 `round`、`roundLimitReached`、`status`、
`counts.dismissed`）。這不允許建立 flag、service skeleton 或空目錄。

## 技術與驗證基線

- Runtime/package manager/test/build target：Bun。
- Application runtime：Effect；platform integration 優先使用 `@effect/platform` 與
  `@effect/platform-bun`。
- TypeScript strict mode；不得使用 `any`，除非 plan 明確說明無法避免的 interop boundary。
- 一般驗收至少執行 `bun run typecheck` 與 `bun test`。`bun run test` 目前包含 build；只有獲得
  build 授權時才執行。需要 compiled binary 的 plan 必須另列 binary smoke。
- 不把 credentials、provider payload、未 redacted 的本機狀態或使用者 source 上傳為 CI artifact。
- Machine-owned schema（report、request、coverage、selection）的版本政策：
  - **改變或移除既有欄位才 bump `schemaVersion`；新增 optional key 不 bump。** 沒有任何 report 由 tagged release
    發布前，只維護 current fixture 與 decoder，不寫 migration。
  - **跨輪狀態（059）是可以重建的快取：** 版本不符或無法解析時捨棄並從第 1 輪開始，不寫 migration。
  - 第一個 tagged release 起重新評估：發布過的 report 版本要保留 previous-version fixture。
  - exit-code gate（032）不進 report schema。

## Status and plan index

Milestone 依 [《產品設計藍圖》](../docs/reference/reviewstuff-product-design.md) §6.4（新 roadmap）。

| Status | Order | Plan | Milestone |
| --- | ---: | --- | --- |
| [ ] TODO | 053 | [Skip Oversized Files Instead Of Failing The Review](./053-skip-oversized-files-instead-of-failing-the-review.md) | M1 本機迴圈 |
| [ ] TODO | 032 | [Define The Review Exit-code Contract](./032-define-the-review-exit-code-contract.md) | M1 本機迴圈 |
| [ ] TODO | 057 | [Define The Report And Finding Contract V2](./057-define-the-report-and-finding-contract-v2.md) | M1 本機迴圈 |
| [ ] TODO | 058 | [Add A Codex CLI Engine](./058-add-a-codex-cli-engine.md) | M1 本機迴圈 |
| [ ] TODO | 020 | [Review A Branch Against Its Merge Base](./020-review-a-branch-against-its-merge-base.md) | M1 本機迴圈 |
| [ ] TODO | 059 | [Keep Review Rounds Across Runs](./059-keep-review-rounds-across-runs.md) | M1 本機迴圈 |
| [ ] TODO | 060 | [Dismiss A Finding With A Reason](./060-dismiss-a-finding-with-a-reason.md) | M1 本機迴圈 |
| [ ] TODO | 061 | [Ship The Review Loop Skill](./061-ship-the-review-loop-skill.md) | M1 本機迴圈 |
| [ ] TODO | 056 | [Measure Review Quality With A Labeled Eval Set](./056-measure-review-quality-with-a-labeled-eval-set.md) | M2 Eval 地基 |
| [ ] TODO | 054 | [Add A Local OpenAI-compatible Engine](./054-add-a-local-openai-compatible-engine.md) | M5 模型中立 |
| [ ] TODO | 055 | [Add An Anthropic Messages Engine](./055-add-an-anthropic-messages-engine.md) | M5 模型中立 |
| [ ] TODO | 025 | [Centralize File Skip Policy](./025-centralize-file-skip-policy.md) | M6 排除規則 |
| [ ] TODO | 024 | [Exclude Review Paths In Config](./024-exclude-review-paths-in-config.md) | M6 排除規則 |
| [ ] TODO | 038 | [Polish The Human Review Report](./038-polish-the-human-review-report.md) | M8 上手與文件（開始前依 `ReviewReportV8` 改寫） |
| [ ] TODO | 039 | [Establish The Pull-request CI Gate](./039-establish-the-pull-request-ci-gate.md) | M8 上手與文件 |
| [ ] TODO | 045 | [Document The Privacy And Security Contract](./045-document-the-privacy-and-security-contract.md) | M8 上手與文件 |
| [ ] TODO | 046 | [Document Installation And First Review](./046-document-installation-and-first-review.md) | M8 上手與文件 |

依本表列序執行，不以 plan 編號大小判定先後。目前下一個 plan 為本表第一列。狀態由 `TODO` → `IN PROGRESS`，完成驗收後
刪除檔案與索引列，不保留 `DONE` 狀態。

**還沒有 plan 的 milestone。** M3、M4、M7、M9 還沒有 plan 檔，寫好後依下表的 milestone 順序插入索引：M3、M4 接在 056
之後、054 之前；M7 接在 024 之後；M9 放在最後。M5 的「Verify 用不同模型家族」與 M8 的 `init`、CI 範例也還沒有 plan。
發布與打包（release artifact、簽章／notarize、Homebrew、npm）等 M8 完成後再規劃。

**刻意不做的 plan（2026-11-30 刪除）：** `--from` 精確 commit 範圍、組合 committed 與 uncommitted scope（併入 020）、
自動推斷 base branch、`--path` 篩選、`config show` 設定來源說明。沒有情境支撐，需要時從 git 歷史找回再改寫。

## Milestones

| Milestone | Plans | Exit state |
| --- | --- | --- |
| M1 本機迴圈 | 053、032、057、058、020、059、060、061 | 在本機用 Codex 訂閱，coding agent 依 skill 跑「寫 → review → 修」的迴圈；結論靠 exit code 與 JSON 分支，輪數有上限，換 worktree 接得上 |
| M2 Eval 地基 | 056 | 能對現行 reviewer 量出 recall、guard 誤報率、耗時，並存下第一份 baseline |
| M3 Review 核心 v2 | 待寫：rubric、規則載入（`REVIEW.md`/`AGENTS.md`，從舊側讀）、整檔分組＋平行、確定性 context＋意圖、第二輪起只送新 diff | eval 數字相對 M2 baseline 有改善 |
| M4 驗證與分級 | 待寫：Verify 階段、Important/Nit/Pre-existing 判定、Important 需證據、去重、nit 上限、`quick` 檔位 | guard 誤報率下降，recall 不退步 |
| M5 模型中立 | 054、055；待寫：Verify 用不同模型家族 | `local-only` 預設下可做完整 review；有非 OpenAI 的第二意見 |
| M6 排除規則 | 025、024 | 集中化的 skip policy 與設定檔裡的 `review.exclude` |
| M7 理解 | 待寫（先依情境文件 §5 做 prototype） | 可略讀誤判為零；只讀 brief 就能說出 AI 改了什麼 |
| M8 上手與文件 | 038、039、045、046；待寫：`init`、CI 範例 | 新使用者與一條 CI pipeline 照文件就能用 |
| M9 Deep | 待寫 | 高風險路徑的 recall 在 eval 上優於 `standard` |

## Plan completion checklist

- 只改該 plan 的 scope，沒有新增後續功能 skeleton。
- 所有 acceptance criteria 有對應測試或明確 opt-in smoke evidence。
- `bun run typecheck` 通過。
- `bun test` 通過；若該命令因 repository script 觸發 build，先取得 build 授權。
- 需要 compiled artifact 的 plan 另跑它列出的 smoke commands。
- Machine-owned schema 依上方版本政策處理；user-authored config 維持 raw config → resolved config，只有實際相容需求才加入 legacy fixture。
- 新增的 error 能在 human 與 machine-readable boundary 被穩定處理。
- 依當前實作更新需要長期維護的文件；下一個 plan 不需要先修正本 plan 的遺留問題。
- 刪除已完成 plan 與索引列，清理相關引用及已完成 milestone；其他 plan 的前置能力改指向
  現有程式、測試或適用文件，不保留已完成 plan 編號作為依據。
