# reviewstuff 產品設計藍圖

- **日期：** 2026-11-08（2026-11-10 補充：§4.5 與 statechart／形式驗證的分工、§5.10 借鏡 pstack）
- **狀態：** 草案，待確認方向後取代 `reviewstuff-product-positioning.md` 並重新規劃 `plans/`
- **讀者：** 決定產品方向與後續 plan 的人

---

## 0. 結論先講

1. **產品仍然有價值，但要換一個位置。** 「一個人寫完程式、請 AI 再看一眼」已經被 Claude Code
   `/code-review`、Codex `/review` 免費覆蓋；「GitHub PR 上的託管式 AI review」已經被 Claude Code Review、
   CodeRabbit、Macroscope 覆蓋。reviewstuff 不該再做「又一個通用 AI reviewer」。
2. **剩下沒被滿足、而且 reviewstuff 現有地基剛好對得上的區塊有三個：**
   - **本機優先、模型中立的 review engine**：託管服務不讓你選模型、不支援 ZDR/HIPAA/CMEK、只支援 GitHub；
     harness 內建 review 綁定自家模型。需要本地模型、GitLab/Gerrit、自架或受管制環境的團隊沒有好選項。
   - **給 agent 迴圈用、會收斂的 reviewer**：agent 寫 → review → 修的迴圈需要穩定的 machine contract、
     跨輪次的 finding 身分、輪數上限、只看新 diff、不重複回報。Claude Code 團隊自己踩過「一個 PR 被 agent
     來回改了 50 次以上」的坑；本機的 `/code-review` 沒有跨輪狀態。
   - **可量測的 reviewer**：每次改 prompt、模型、規則都能用自己的 incident/revert 案例重新評分。
     業界最佳實踐明確要求這件事，但沒有任何開源 review 工具內建。
3. **一句話定位：** reviewstuff 是**本機優先、模型中立、為 agent 迴圈與 CI 設計、內建評測的 code review
   engine**。它是別人呼叫的引擎，不是 PR 介面，也不做 merge 決策。
4. **現有程式碼地基保留**（git、config、privacy、redaction、engine 抽象），**review 核心重做**，
   **plans 全部依本文件重新規劃**。

---

## 1. 參考資料

| 類別 | 來源 | 讀了什麼 |
|---|---|---|
| 實務文章 | [How the Claude Code team does code review（Addy Osmani）](https://x.com/addyosmani/status/2114604912520921136) | 六層防線、收斂、評測、人類角色 |
| 實務觀點 | [poteto：formal methods 與 statechart](https://x.com/poteto/status/2118416074601545968)、[statechart companion skill](https://x.com/poteto/status/2113398433977659654)、[「不需要 software factory」](https://x.com/poteto/status/2118613050462728659) | 分層驗證、在意圖層級 review、確定性優先 |
| 產品文件 | [Claude Code Review](https://code.claude.com/docs/en/code-review)、[Customize（REVIEW.md）](https://code.claude.com/docs/en/code-review-customize)、[Pull requests（severity、re-review）](https://code.claude.com/docs/en/code-review-pull-requests)、[本機 /code-review](https://code.claude.com/docs/en/code-review-local) | 託管服務與本機指令的完整行為 |
| 原始碼 | Codex（`codex-rs` review task 與 rubric）、Claude Code `code-review` / `pr-review-toolkit` plugin、[Alibaba OCR](https://github.com/alibaba/open-code-review)、[Qodo PR-Agent](https://github.com/qodo-ai/pr-agent)、[Shippie](https://github.com/mattzcarey/shippie)、[pstack](https://github.com/cursor/plugins/tree/main/pstack)（獨立使用的同步 mirror：[backnotprop/pstack](https://github.com/backnotprop/pstack)）、[T3 Code](https://github.com/pingdotgg/t3code)（`.macroscope/`、`.coderabbit.config.ts`、`evals/`、review comment UX） | 架構、context 策略、finding schema、驗證、預算、評測 |
| 工作流程 | pstack guide（`docs/guide/01`–`10`）與 skill：`interrogate`、`blast-radius`、`statechart`、`create-formal-verification-skill`、`maintain-formal-verification-skill`、`correct` | 證據要求、丟棄理由、驗證與程式碼的同步、深層驗證的使用時機 |

不採用任何第三方 benchmark 數字作為依據；品質判斷一律等自己的 eval（§7）。

---

## 2. 2026 年 code review 最佳實踐

以下每一條都至少有兩個獨立來源支持，括號內是來源。

### 2.1 角色：review 是分層防線中的一層

- **BP1 — review 不是唯一關卡。** Claude Code 團隊用六層：作者端驗證 → 每個 PR 的 AI review → 可擋的
  security review → CI → 依風險分級的人類核准 → merge queue/feature flag/分階段發佈，最後是快速 rollback。
  poteto 的說法一致：型別與 lint 等約束、測試與 eval 等經驗驗證、必要處的形式驗證，「各自都抓不完，疊起來才夠」。
  （Addy、poteto）
- **BP2 — 驗證先於 review。** 先要求 agent 交出「跑得出來的結果」，再用新的 context review diff。
  Boris Cherny 估計驗證流程能讓輸出品質提升 2–3 倍。pstack 更極端：沒實際跑過的 finding 一律不報。
  （Addy、pstack `interrogate`）
- **BP3 — 確定性優先，token 花在刀口上。** 能用規則、型別、lint 擋的就不要用 LLM；重複出現的 finding
  要回頭變成 lint、文件或規則。（poteto、Addy「fix it at the source」、pstack `correct`）

### 2.2 流程：Find → Verify → Rank → Post

- **BP4 — 多個 finder 平行找，再獨立驗證。** Claude Code Review 的四階段是 Find（多 agent 平行）→ Verify
  （過濾 false positive，內部用投票）→ Rank（去重、依嚴重度排序）→ Post。Claude plugin 是每個 finding
  一個驗證 agent；OCR 有獨立的 filter 步驟；pstack 重跑每個 finding 的指令，並用不同模型家族當評審。
  （Claude Code Review、Claude plugin、OCR、pstack）
- **BP5 — 平行化要切對單位。** OCR 依檔案分組、各組平行；Claude 依審查角度拆 agent。沒有任何工具以
  hunk 為單位截斷；會處理大小的工具都以**整個檔案**為最小單位。（OCR、PR-Agent、Claude）
- **BP6 — 依風險調整深度。** Quick / Standard / Deep 三檔；風險由**變更內容**決定，不由作者決定；
  有些路徑（CI workflow、auth、billing）永遠要求更高標準。（Claude Code Review、Addy、Macroscope approvability）

### 2.3 Context：diff 是範圍，不是全部

- **BP7 — 看 diff，也看周邊程式碼與意圖。** 「diff 依整個 codebase 與作者陳述的 PR 意圖來分析」，檢查
  變更是否真的解決問題、是否融入整體系統、是否破壞其他部分。七套工具沒有一套只給模型 diff 前後 3 行。
  （Addy、Claude Code Review、Codex、OCR、PR-Agent、Shippie、pstack）
- **BP8 — 以意圖為判斷基準。** pstack 先用一段話寫出變更意圖，再判斷 finding 是否「破壞意圖」；poteto 用
  statechart 把隱含的狀態機畫出來，讓 review 停在「是否符合意圖」這個較高層次。（pstack、poteto、PR-Agent ticket compliance）
- **BP9 — repo 自有的 review 規則。** `CLAUDE.md` 當專案 context，`REVIEW.md` 專寫 review 規則：重新定義
  嚴重度、限制 nit 數量、列出不要報的路徑與類別、要求證據。依路徑套用。（Claude Code Review、Codex AGENTS.md、
  OCR rule 檔、Macroscope check-run agents、CodeRabbit path instructions）
- **BP10 — 規則從 base 讀，不從 PR 本身讀。** Claude Code Review 只從受保護的 base/default 分支讀
  `REVIEW.md`，PR 不能放寬自己的審查規則。T3 的 triage skill 也只從可信的 `main` SHA 讀政策。
  （Claude Code Review、T3 contribution-triage）

### 2.4 Finding：少而準、有證據

- **BP11 — 只報這次變更引入的、可行動的正確性問題；沒有 finding 是合法結果。** 過濾風格、lint、CI 已擋的、
  吹毛求疵、依賴未說明假設的臆測。（全部七套工具）
- **BP12 — 既有問題另外標示，不算作者的帳。** Claude Code Review 的三個等級是 🔴 Important、🟡 Nit、
  🟣 Pre-existing。（Claude Code Review、Addy）
- **BP13 — finding 要有證據。** 至少要有 `file:line` 與觸發情境；更高一級是可重跑的指令。pstack 的
  evidence ladder：你說的 → 指出 `file:line` → 走過失敗路徑 → 實際跑過 → 在執行中的 app 重現。
  （Codex rubric、PR-Agent、Claude「Why this was flagged」、pstack `blast-radius`）
- **BP14 — 報 bug 的類別，不只報一行。** 讓作者一次修完同一類問題，減少來回。（Addy）

### 2.5 迴圈：必須收斂

- **BP15 — 限制輪數，後續只看新 diff，不重複回報。** Claude Code 團隊發現 reviewer 一再標記的內容
  約 59% 其實是第一輪就存在的程式碼；後來改成：三輪後要求作者重新評估做法、之後只 review 新 diff、
  不重複回報、沒有新變更就沿用上次結果。agent 作者處理一個 nit 的成本遠高於人類。（Addy、Claude Code Review re-review）

### 2.6 Gate：reviewer 不做 merge 決策

- **BP16 — review 不核准也不阻擋；由政策決定。** Claude Code Review 的 check run 一律 neutral，但提供
  機器可讀的嚴重度計數讓 CI 自行決定。Macroscope 的每個 check 可設 blocking 或 neutral。security review
  可以擋。bot 的核准不能算人類核准。（Claude Code Review、Addy、Macroscope）

### 2.7 改進：用自己的資料評測

- **BP17 — 用 incident 與 revert 建 eval，任何 prompt/工具/模型變更都重新評分。** 同時量雜訊：在已知乾淨的
  PR 上跑、記錄人類對每則評論的處理（修了 / 拒絕 / 確認是刻意的 / 無所謂）、追蹤收斂所需輪數。
  （Addy、T3 `evals/`）
- **BP18 — eval 有 bad 與 guard 兩種 case，以位置命中評分、多次取樣、與 baseline 比較。**
  T3 的做法：命中目標行範圍（容許 ±2 行）就算抓到；guard case 必須零 finding；每個 case 跑 2 次、
  不一致補第 3 次；與同模型的 baseline 比較；摘要記錄 prompt hash。（T3 `evals/`、Addy）

---

## 3. 市場地圖

| 類別 | 代表 | 在哪裡跑 | 模型 | context | 驗證 | 規則 | 跨輪收斂 | 本機/受管制環境 |
|---|---|---|---|---|---|---|---|---|
| 託管 PR 服務 | Claude Code Review、CodeRabbit、Macroscope | 供應商雲端 | 供應商選 | diff＋周邊程式碼 | 有（投票） | REVIEW.md / 設定檔 | 有 | ❌（Claude：不支援 ZDR/HIPAA/CMEK，限 GitHub） |
| harness 內建 | `/code-review`、Codex `/review`、ultrareview | 開發者 session / 雲端沙箱 | 綁自家 | agent 自己讀 repo | Claude 有，Codex 無 | CLAUDE.md / AGENTS.md | ❌ 無跨輪狀態 | 部分 |
| 開源 CLI | OCR、PR-Agent、Shippie | 本機或 CI | 可選 | OCR/Shippie 用 agent，PR-Agent 只用 diff＋函式範圍 | OCR 有 | 各自格式 | ❌ PR-Agent 有部分 | ✅ |
| skill | pstack、Claude plugin | 開發者 session | 跟 harness | agent 讀 repo，pstack 會實際執行 | 有（最嚴格） | skill 本身 | ❌ | 跟 harness |

**觀察：**

- 「跨輪收斂」只有託管服務做得好，本機工具都沒有。
- 「內建 eval」沒有任何工具提供給使用者；Claude Code 團隊與 T3 都是自己另外寫。
- 「本機＋模型中立＋有驗證」只有 OCR 接近，但它沒有跨輪狀態、沒有 eval、預設排除測試檔。

---

## 4. reviewstuff 的位置

### 4.1 在六層防線中的位置

| 層 | 誰在做 | reviewstuff |
|---|---|---|
| 1. 作者端驗證＋新 context review | harness、skill | ✅ **主戰場**：agent 在迴圈中呼叫，取得結構化、會收斂的 finding |
| 2. 每個 PR 的 AI review | 託管服務、開源 CLI | ✅ **主戰場**：給不能或不想用託管服務的團隊，在自己的 CI 跑 |
| 3. 可擋的 security review | 託管服務、`/security-review` | ⚪ 用規則與 blocking 政策支援，不另做產品 |
| 4. CI 檢查 | lint、型別、測試 | ⚪ 提供 exit code 與機器可讀輸出，接進既有 CI |
| 5. 依風險分級的人類核准 | branch protection、CODEOWNERS | ❌ 不做；只輸出風險訊號 |
| 6. merge queue、flag、rollback | 平台 | ❌ 不做 |
| 改進迴圈：incident → eval | 各團隊自己做 | ✅ **差異化**：內建 eval |

### 4.2 目標使用者

1. **在 agent 迴圈裡呼叫 reviewer 的開發者與 agent**：Claude Code、Codex、Cursor、OpenCode 等任何 harness。
2. **不能把程式碼交給託管服務的團隊**：受管制產業、ZDR、自架 Git、air-gapped、只允許本地模型。
3. **想要可量測、可調校 reviewer 的團隊**：要用自己的 incident 驗證 reviewer 設定的人。

### 4.3 核心價值主張

| 價值 | 為什麼別人沒做好 |
|---|---|
| **本機優先、模型中立** | 託管服務不給選模型、限 GitHub、不支援受管制設定；harness 綁自家模型 |
| **獨立的第二意見** | 同一個 agent 與模型家族 review 自己寫的程式，盲點相同；pstack 與 show-me-your-work 都要求跨模型家族 |
| **agent 迴圈會收斂** | 本機工具沒有跨輪狀態；這是 agent 作者最痛的地方 |
| **可量測** | 沒有任何工具內建 eval |
| **一份規則、任何 harness** | 本機 `/code-review` 不讀 `REVIEW.md`，Codex 讀 `AGENTS.md`；reviewstuff 讀同一份規則，不論誰呼叫 |
| **資料流可控** | 預設 local-only、送出前 redaction、`--dry-run-request` 預覽 |

### 4.4 非目標

- PR 介面、inline comment 的 GitHub App、託管服務
- merge 決策、人類核准流程、merge queue
- 自動修 code（交給呼叫它的 agent）
- 形式驗證、statechart 產生（交給 pstack 這類 skill；reviewstuff 只負責提醒何時該用，見 §4.5）
- review 沒有程式碼的抽象計畫或設計文件（pstack：對抽象計畫做對抗式 review 只會想像出不會發生的風險，先用 prototype 回答問題）
- 成本報表

### 4.5 與 statechart、形式驗證的分工

三者回答不同的問題，互補而不合併：

| | reviewstuff | `/statechart` | 形式驗證 skill（`create-formal-verification-skill` 產生） |
|---|---|---|---|
| 回答的問題 | 這次變更有沒有引入問題？ | 這個流程的行為符合意圖嗎？ | 某個關鍵性質在所有事件順序下都成立嗎？ |
| 觸發方式 | 每次變更自動跑（agent 迴圈、pre-push、CI） | 人或 agent 針對一個流程主動呼叫 | 建立一次；之後改到被驗證的程式碼就重跑 |
| 成本 | 秒到分鐘，不需人介入 | 分鐘級；規則與狀態命名需要人確認 | 建立時高；重跑低（一個指令） |
| 產出 | findings、verdict、counts | 狀態圖＋每條違規規則的最短路徑 | 可重跑的 check、涵蓋紀錄、同步 commit |
| 執行環境 | 本機或 CI，無額外依賴 | 需要 TLC（Java），pstack 透過 mise 自動準備 | 依工具而定（TLA+、SMT、proof assistant、生成輸入測試） |

**`/statechart` 的使用時機。** 程式裡有隱含的狀態機時才用：產品流程（結帳、onboarding、離線同步、遊戲關卡）、
job 或訂單生命週期、協定、重試／lease／lock。具體時間點：

1. **寫 code 前的設計階段**：和 PM、設計師把「使用者看到什麼」的規則寫成 invariant，先對齊意圖。
2. **AI 完成一個流程的大改動後**：不逐行讀幾千行，而是看狀態圖判斷行為是否符合意圖，縮小 review 面（poteto 的主要用法）。
3. **出現「卡住、不可能的狀態、重複執行、順序錯亂」類 bug 時**：用反例的最短路徑定位，再在真實程式碼上逐步重現。
4. **向不讀程式碼的人解釋行為時**：狀態圖與檢查過的模型出自同一份 spec，不會互相脫節。

不適合：純資料轉換、CRUD、樣式、小修；無法抽象成小而有限狀態的系統；每次 diff 都要跑的自動迴圈。

**形式驗證 skill 的使用時機。** 程式碼有一個「壞了會傷害使用者、測試又很少走到」的承諾，例如「一個 job 不會同時跑兩次」。
建立一次，之後每次改到涵蓋的程式碼就重跑；合併或重構跳過它時，用 `maintain-formal-verification-skill` 把驗證拉回同步。

**reviewstuff 的接點：** 不產生 spec、不跑 TLC，只在 report 的 `escalations` 中提醒（§5.4、§5.10）：
改到已宣告的驗證區域時提醒重跑對應 check；改到狀態機類邏輯時建議用 `/statechart` 或形式驗證；
Important finding 只有 `cited` 證據時建議做對抗式驗證。提醒預設不觸發 gate，規則可改為 blocking。

---

## 5. 產品架構

### 5.1 管線

```
Scope ─▶ Select ─▶ Plan ─▶ Context ─▶ Find ─▶ Verify ─▶ Rank ─▶ Converge ─▶ Output
(git)   (規則)    (分組)   (組裝)    (平行)   (獨立)    (分級)   (跨輪)      (契約)
```

| 階段 | 做什麼 | 確定性 / LLM | 依據 |
|---|---|---|---|
| **Scope** | 未 commit、`--base` merge-base、`--from` 精確範圍、單一 commit | 確定性 | 全部工具 |
| **Select** | 排除 binary、lockfile、generated、vendor、過大檔案、`.reviewstuffignore`；每個排除都寫入 coverage 並附理由 | 確定性 | OCR、PR-Agent、Macroscope ignore |
| **Plan** | 以**整個檔案**為單位分組；依風險排序（路徑規則＋變更類型）；決定每組深度 | 確定性為主，可選 LLM 分組 | OCR、Addy 風險分級 |
| **Context** | 函式範圍（`-W`）、小檔整份、變更 symbol 的定義與呼叫端、對應測試、**意圖**（commit message、`--intent`）、適用的規則 | 確定性（quick/standard）；有上限的 agent（deep） | Addy、PR-Agent、OCR、pstack |
| **Find** | 每組一個 request，**平行執行** | LLM | OCR、Claude |
| **Verify** | 每組一次獨立驗證；可指定不同模型家族。保留條件：問題成立**而且**破壞陳述的意圖或違反規則；同根因的合併；被丟掉的候選記錄理由 | LLM | Claude Code Review、OCR、pstack `interrogate` |
| **Rank** | 去重、分成 Important / Nit / Pre-existing、套用 nit 上限、依規則調整嚴重度；Important 至少要有 `cited` 證據，否則降級；產生 `escalations` | 確定性＋規則 | Claude Code Review、pstack |
| **Converge** | 對照上一輪：新增 / 仍未解 / 已修 / 已駁回；計算輪數 | 確定性 | Addy、Claude re-review |
| **Output** | JSON report、人類可讀報告、exit code、給 agent 的格式 | 確定性 | Claude check run、T3 ReviewCommentContext |

### 5.2 檔位：速度與品質的取捨

總耗時主要取決於**必須依序完成的 LLM 階段數**，平行的呼叫不會增加總耗時。

| 檔位 | Context | Find | Verify | 依序階段 | 適用 |
|---|---|---|---|---|---|
| `quick` | 確定性擴充 | 各組平行 | ❌ | 1 | agent 迴圈中頻繁呼叫、pre-commit |
| `standard`（預設） | 確定性擴充 | 各組平行 | 每組一次 | 2 | pre-push、一般 CI |
| `deep` | ＋有輪數上限的 agent（read、grep），記錄讀過哪些檔案 | 各組平行 | 每組一次，可跨模型家族 | 2（agent loop 內多輪） | 高風險路徑、release 前 |

- 檔位可由路徑規則自動提高，例如 CI workflow、auth、migration 一律 `deep`。
- 每個 request 有大小上限（品質與平行度的需要）；**沒有**全域成本上限。
- `deep` 中「在隔離 worktree 實際執行 repro」是未來的選項，必須明確 opt-in。

### 5.3 規則系統

- **讀取的檔案：**
  - `REVIEW.md`（根目錄＋子目錄，依路徑套用），格式與 Claude Code Review 相容，同一份檔案兩邊都能用。
  - `AGENTS.md`、`CLAUDE.md` 當專案 context。
  - `.reviewstuff.yaml` 只放執行設定（engine、model、privacy、檔位），不放 review 規則。
- **從哪個版本讀：** 一律從這次 review 的**舊側**讀，也就是 merge-base、`--from` 端點，或未 commit 範圍時的
  `HEAD`。這樣 PR 永遠不能放寬自己的審查規則，本機與 CI 的語意也一致。
- **規則能做的事：** 重新定義 Important、nit 上限、不要報的路徑與類別、必查項目、證據要求、強制提高檔位、
  標記為 blocking。
- **驗證區域宣告：** `.reviewstuff.yaml` 的 `verification` 區塊列出哪些路徑有外部驗證守著。它是 metadata，不是 review
  規則，同樣從舊側讀。

  ```yaml
  verification:
    - name: job-lease-never-runs-twice
      paths: ["src/jobs/lease/**", "src/jobs/retry.ts"]
      check: "/verify-job-lease"        # skill 名稱或指令，原樣顯示給呼叫者
      syncedAt: 3f2c1ab                 # 最後確認驗證描述與程式碼一致的 commit
  ```

  diff 碰到 `paths` 就產生 `rerun-verification` escalation；若 `syncedAt` 之後到舊側之間這些路徑已經變過
  （`git diff --quiet <syncedAt> <old> -- <paths>`），另外標示驗證已過期。全程確定性，不呼叫模型。
  做法來自 pstack 形式驗證 skill 的「涵蓋紀錄＋同步 commit」；reviewstuff 不解析 pstack 產生的 skill 內容，
  只讀這份宣告。

### 5.4 Finding schema v2

```ts
interface ReviewFindingV2 {
  id: string               // 本輪內唯一
  fingerprint: string      // 跨輪身分：類別＋路徑＋snippet 正規化後的 hash
  title: string            // ≤ 80 字，祈使句
  body: string             // 為什麼是問題＋觸發情境；≤ 1 段
  severity: "important" | "nit" | "pre-existing"
  category: "correctness" | "security" | "performance" | "maintainability" | "rule"
  confidence: number       // 0–1
  file: string
  startLine: number        // 由 snippet 比對 diff 算出，不信任模型給的行號
  endLine: number
  snippet: string          // 模型逐字引用被評論的程式碼
  evidence?: {             // 證據等級，參考 pstack evidence ladder
    level: "cited" | "traced" | "executed"
    detail: string         // file:line 引用、走過的路徑，或指令與輸出
  }
  bugClass?: string        // 同類問題的名稱，讓作者一次修完
  suggestion?: string      // 可直接套用的替換程式碼
  ruleSource?: string      // 觸發的規則檔與段落
  status: "new" | "open" | "fixed" | "dismissed"  // 由 Converge 階段決定
}

interface ReviewReportV8 {
  verdict: "no-issues" | "issues-found" | "incomplete"
  intent: string           // 本次 review 理解到的變更意圖
  counts: { important: number; nit: number; preExisting: number }
  round: number            // 這是第幾輪
  findings: ReviewFindingV2[]
  dropped: Array<{         // Verify 丟掉的候選；人類報告預設只顯示數量，--verbose 與 JSON 顯示全部
    title: string
    file: string
    reason: "not-reproducible" | "does-not-break-intent" | "duplicate" | "out-of-scope" | "rule-excluded"
    detail: string
  }>
  escalations: Array<{     // 建議交給更深的驗證；預設不觸發 gate
    kind: "rerun-verification" | "model-check" | "adversarial-check"
    paths: string[]
    reason: string
    suggested: string      // 例如 "/verify-job-lease"、"/statechart"、"/interrogate"
    stale?: boolean        // rerun-verification 時，驗證是否已落後程式碼
  }>
  coverage: ...            // 沿用現有 coverage，每個排除都有理由
}
```

設計理由：

- `snippet` 由模型逐字引用，行號由程式碼計算，避開模型算不準行號的弱點（OCR、T3）。
- `fingerprint` 讓下一輪辨識同一個問題，實現「不重複回報」（Addy）。
- `verdict` 與 `counts` 讓 CI 直接決定 gate，不必解析 findings（Claude check run 的嚴重度計數）。
- `intent` 讓人類一眼確認 reviewer 有沒有理解對（pstack、poteto）。
- `dropped` 讓「被過濾掉什麼、為什麼」可稽核，使用者能推翻判斷，也能拿來調 eval（pstack `interrogate` 的 Dropped 段落）。
- `escalations` 把「這裡需要更深的驗證」與「這裡有 bug」分開，避免用 finding 表達不確定（§4.5）。

### 5.5 收斂（agent 迴圈）

- 每次 review 在 `.reviewstuff/` 記錄本輪的 fingerprints、狀態、scope 端點與輪數。這取代舊的
  session/query/repair-prompt 規劃，只保留收斂需要的最小狀態。
- **第二輪起預設只 review 自上一輪以來的新 diff**；未變動的 open finding 直接沿用，不重新產生。
- **不重複回報**已駁回的 finding。駁回方式是 `reviewstuff dismiss <id> --reason "..."`，或由 agent 寫入同一份狀態。
- **輪數上限**（預設 3）：超過時 verdict 附上「請重新評估做法」的訊號，而不是繼續挑新問題。
- 沒有新變更時直接回傳上一輪結果，不呼叫模型。

### 5.6 Gate 政策

- reviewstuff 不核准也不阻擋，只輸出 verdict 與 counts。
- exit code 由政策決定：預設 findings 不影響 exit code；`--fail-on important` 或規則中的 blocking 類別才會
  讓 exit code 非零。
- Pre-existing 永遠不觸發 gate。
- 無法完成（timeout、coverage 不完整）時 verdict 為 `incomplete`，不得被當作「沒有問題」（Claude 的「缺少計數行就視為沒有結論」）。

### 5.7 Privacy

- `quick` / `standard`：送出的內容完全由程式碼事先組好，`--dry-run-request` 能精確預覽，維持現有承諾。
- `deep`：agent 會讀額外檔案。用本地模型時資料不離開本機；用雲端模型時必須 `cloud-allowed`，並在 report
  記錄讀過的每個檔案（從「送出前預覽」改為「送出後可稽核」）。所有讀取都經過相同的 redaction 與 ignore 規則。
- 秘密路徑（`.env`、金鑰檔）永遠不送出，規則也不能覆寫（OCR）。

### 5.8 Eval（產品功能，不只是內部工具）

- `reviewstuff eval`：在使用者自己的 repo 上評測目前的 reviewer 設定。
- **Case 來源：**
  - `reviewstuff eval add --from-fix <sha>`：把一個修 bug 的 commit 轉成 case，修之前的版本是 bad case，
    修改的位置是目標。
  - 也可以從 revert 建立 case。
  - guard case：已知乾淨的變更，必須零 Important。
- **評分：** finding 落在目標行範圍 ±2 行即算命中；guard 必須零 Important；每個 case 取樣 2 次、不一致補第 3 次。
- **指標：** recall、guard 的 false-positive rate、收斂所需輪數、總耗時。
- **比較：** 與 baseline 比較，摘要記錄 prompt、規則與模型的 hash。
- reviewstuff 本身的開發也用同一套 harness，任何 prompt、模型、規則變更都要重新評分。
- **重複類別回饋（之後）：** 同一個 `bugClass` 在不同 review 中出現兩次以上，report 提示把它變成 lint、型別或規則，
  並用 `eval add --from-fix` 證明新檢查能抓到過去那次錯誤（pstack `correct`：出現兩次才算一類，新檢查要在真實的舊錯誤上失敗）。

### 5.9 整合介面

| 介面 | 給誰 |
|---|---|
| CLI ＋ `--json` | CI、腳本 |
| agent 格式輸出（finding 帶路徑、行範圍、snippet、body） | 任何 harness 的 agent |
| Claude Code / Codex skill 範本 | 讓 agent 在迴圈中正確呼叫並處理收斂訊號 |
| GitHub Actions / GitLab CI 範例 | 第 2 層的 PR review |
| MCP server | 之後再評估 |

CLI 本身要讓 agent 好用（pstack guide「build the lever」列的特質）：少數幾個能組合、各自做實事的指令；
有副作用的動作提供 `--dry-run`；錯誤訊息說明下一步該做什麼；完整的 `--help`；機器可讀的 JSON 輸出。

### 5.10 借鏡 pstack 一覽

| pstack 的做法 | 出處 | 放進 reviewstuff 的位置 |
|---|---|---|
| 先用一段話寫出意圖，finding 要破壞意圖才算 | `interrogate`、`in-your-own-words` | `intent` 欄位、Verify 保留條件（§5.1、§5.4） |
| 沒被證明的 finding 丟掉，並列出丟掉的數量與理由 | `interrogate` Dropped | `dropped` 欄位（§5.4） |
| 證據階梯：說法 → `file:line` → 走過路徑 → 實際執行 → 在 app 重現 | `blast-radius`、`prove-it-works` | `evidence.level`；Important 至少 `cited`（§5.1、§5.4） |
| 判斷的 agent 不是寫的 agent；評審用不同模型家族 | `arena`、Shipping playbook | Verify 可指定不同模型家族（§5.1） |
| 驗證要記錄涵蓋範圍與同步 commit，程式碼變了就知道驗證過期 | `create-` / `maintain-formal-verification-skill` | `verification` 宣告與 `rerun-verification` escalation（§5.3） |
| 狀態機類邏輯用 statechart／model checking，在意圖層級 review | `statechart`、poteto | `model-check` escalation 與使用時機（§4.5） |
| 同類錯誤出現兩次就變成自動檢查，並證明它抓得到舊錯誤 | `correct` | 重複類別回饋（§5.8） |
| 無法驗證時說 inconclusive，不給沒有證據的自信結論 | guide 06 | `verdict: "incomplete"`（§5.6） |
| 不 review 沒有程式碼的抽象計畫 | guide 04、10 | 非目標（§4.4） |
| agent 好用的 CLI 特質 | guide 06 | §5.9 |

**不借鏡的部分：**

- 每個 finding 都要實際執行才保留：太慢，也需要可執行環境。reviewstuff 只在 `deep` 的未來選項考慮（§8 第 2 點），
  其餘情況用 `escalations` 把需要執行的驗證交出去。
- 依賴 pstack 的指令、路徑或檔案格式：pstack 自己說明這些在版本之間會變。reviewstuff 只建議 skill 名稱，
  並讀自己的 `verification` 宣告。

---

## 6. 從現況到藍圖

### 6.1 保留

- git 層、scope 收集、diff parser
- config 載入與優先順序
- privacy 決策、redaction、`--dry-run-request`
- engine 抽象與 OpenAI engine
- coverage 概念（每個跳過都有理由）

### 6.2 重做

| 現況 | 改成 |
|---|---|
| `--unified=3`，只給 diff | 確定性 context 擴充＋意圖＋規則 |
| 單一 request，按字母輪流挑 hunk 截斷 | 以整檔為單位分組，平行多 request |
| 一句話的 prompt | 依 §2.4 寫成的 rubric＋repo 規則 |
| `ReviewFindingV1`（單一 line、message） | `ReviewFindingV2`（§5.4） |
| 無驗證 | Verify 階段 |
| `workload: light/standard` 只調預算 | `quick/standard/deep` 三檔 |

### 6.3 現有 plans 的處置

| 處置 | Plans |
|---|---|
| 併入新 milestone，內容沿用 | 019、020（scope）、053、025、024（select）、032（gate）、054、055（engines）、039（本 repo CI） |
| 依本文件重寫 | 056（eval，改為產品功能）、038（report 呈現）、045、046（文件） |
| 刪除 | 035（與 agent 能力相衝突）、027–031（以 §5.5 的最小收斂狀態取代）、033、034、036、037 |
| 延後，需要時再寫 | 021、022、023、048 |

### 6.4 新 roadmap

| Milestone | 內容 | 完成時可觀察的狀態 |
|---|---|---|
| **M0 Eval 地基** | eval harness、`--from-fix` 建 case、bad/guard 種子 case、baseline 比較 | 能對現行 reviewer 量出 recall、guard FP、耗時 |
| **M1 Review 核心 v2** | finding schema v2、rubric、規則載入（REVIEW.md/AGENTS.md，從舊側讀）、整檔分組＋平行、確定性 context＋意圖 | eval 數字相對 M0 baseline 有改善 |
| **M2 驗證與分級** | Verify 階段（意圖保留條件、`dropped`）、Important/Nit/Pre-existing、Important 需證據、去重、nit 上限、`quick/standard` 檔位 | guard FP 下降，recall 不退步 |
| **M3 模型中立** | 本地 OpenAI-compatible、Anthropic；Verify 可用不同模型家族 | 在 `local-only` 預設下可做完整 review |
| **M4 Scope 與排除** | `--base`、`--from`、集中化 skip policy、`.reviewstuffignore` | 可 review 分支與指定範圍 |
| **M5 收斂** | 跨輪狀態、fingerprint、只看新 diff、輪數上限、dismiss | agent 迴圈 eval 中收斂輪數有上限 |
| **M6 整合** | exit-code 政策、agent skill 範本、CI 範例、文件、`verification` 宣告與 `escalations` | 一個 agent 與一條 CI pipeline 能直接使用；改到驗證區域時會收到重跑提醒 |
| **M7 Deep** | 有上限的 agent context、讀檔紀錄、依路徑自動升級 | 高風險路徑的 recall 在 eval 上優於 `standard` |

順序理由：沒有 M0 就無法判斷 M1 以後的任何改動是否有效；M5 依賴 M1 的 fingerprint 與 snippet。

---

## 7. 如何確認方向是對的

### 7.1 成功條件

| 問題 | 驗證方式 | 通過門檻 |
|---|---|---|
| 品質是否夠好？ | 在自己的 eval 上，與同一模型跑 `/code-review` 或 Codex `/review` 比較 | recall 不明顯落後，guard FP 不高於對方 |
| 是否真的會收斂？ | agent 迴圈 eval：agent 修、reviewstuff 再審，直到 verdict 為 no-issues | 中位數 ≤ 2 輪，沒有任何 case 超過上限仍在新增 finding |
| 本機是否可用？ | 只用本地模型、`local-only` 完成 standard review | 中型 PR 的總耗時可接受（具體數字由 M0 量出後訂定） |
| 是否有人要用？ | 自己的 repo 與 agent 迴圈 dogfood | 持續使用，且 dismiss 比例逐漸下降 |

### 7.2 何時該停下來重新評估

- M2 完成後，在相同模型下品質仍明顯不如 harness 內建 review，而且差距來自 context 不足、只能靠 agent 讀 repo 才能補上。這時「確定性 context」路線不成立，應改以 `deep` 為預設，或轉為包裝 harness 內建 review 的收斂與 eval 層。
- 託管服務或 harness 內建 review 開始提供本機執行、模型選擇與跨輪狀態。這時差異化只剩 eval 與受管制環境，要重新評估範圍。

---

## 8. 待決定的問題

1. **`standard` 是否允許 agent 讀 repo？** 建議否，維持 `--dry-run-request` 的精確預覽；只在 `deep` 開放。
2. **`deep` 是否要能在本機執行 repro？** 建議先不做，等 eval 顯示 `cited/traced` 證據等級不夠時再加。
3. **`REVIEW.md` 是否完全相容 Claude Code Review 的格式？** 建議相容（同一份檔案兩邊都能用），但不依賴其
   protected branch 判斷；reviewstuff 一律從舊側讀。
4. **Pre-existing 要不要報？** 建議報但不觸發 gate，並可用規則關閉。
5. **舊的定位文件** `reviewstuff-product-positioning.md` 確認方向後刪除，內容已併入本文件 §4。
6. **`model-check` escalation 怎麼判斷？** 建議由 Find 階段的模型對每組標記「含狀態機類邏輯」，Rank 階段再依
   規則決定是否輸出；不做純路徑或關鍵字的啟發式，避免雜訊。是否輸出可用規則關閉。
7. **要不要自動讀 pstack 產生的驗證 skill？** 建議不要。它的涵蓋紀錄是給 agent 讀的文字，格式不保證穩定；
   改為在 agent skill 範本中請 agent 建立驗證時順手寫入 `.reviewstuff.yaml` 的 `verification` 宣告。
