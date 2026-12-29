# reviewstuff 產品設計藍圖

- **日期：** 2026-11-08（2026-11-12 修訂：所有能力內建，不連結外部 skill；§4.6 內建狀態機行為檢查、§4.7 幫開發者維持對產品的理解（當時編號為 §4.5、§4.6）、§5.10 借鏡 pstack；2026-11-18 修訂：§2.7 更正 T3 eval 的描述，§5.8 eval 先作為內部工具；2026-11-29 修訂：定位收斂為「AI 工廠裡的 review 節點」，改寫 §0，新增 §4.1（在 AI 工廠中的位置），改寫 §4.3–§4.5（目標使用者、核心價值主張、非目標），其後小節順延一號，§3 補上 tstack，§7.2 補上 skill 的停止條件；同日依情境文件 §3.11「沒人盯的 AI 工廠」補上 §5.4 的 `roundLimitReached` 與 `counts.dismissed`、§5.5 的跨輪狀態位置、§5.6 的 exit code 契約，§6.4 改為介面契約優先並把收斂提前；2026-11-30 修訂：§6.3、§6.4 改為「本機迴圈」優先，M1 合併介面契約、Codex CLI engine、`--base`、最小收斂與迴圈 skill，Eval 地基改為 M2，刪除沒有情境支撐的 scope plan）
- **狀態：** 方向已確認（2026-11-29），已取代舊的定位文件；`plans/` 已依 §6.4（新 roadmap）重新規劃（2026-11-30）
- **讀者：** 決定產品方向與後續 plan 的人
- **上游：** [《使用情境設計》](reviewstuff-usage-scenarios.md)。指令、檔位與輸出都從情境推導；兩份衝突時以情境文件為準。

---

## 0. 結論先講

1. **產品仍然有價值，但要換一個位置。** 「一個人寫完程式、請 AI 再看一眼」已經被 Claude Code
   `/code-review`、Codex `/review` 免費覆蓋，pstack、tstack 這類 skill 更把證據要求、多輪收斂、防止範圍擴大都寫成
   prompt，個人在 harness 裡放一個 skill 加一份 `REVIEW.md` 就夠了；「GitHub PR 上的託管式 AI review」已經被
   Claude Code Review、CodeRabbit、Macroscope 覆蓋。reviewstuff 不該再做「又一個通用 AI reviewer」。
2. **定位：AI 工廠裡的 review 節點。** AI 工廠是由 agent 串起來、沒有人在旁邊盯的流程：寫 → 驗證 → review →
   開 PR → merge。tstack `full-send` 與 pstack `autopilot-full` 都是這種流程，而且有一致的分工：需要判斷的節點用
   skill，需要確定性的節點（等待、狀態、關卡）用 CLI 或 script（tstack `pr-wait`、pstack `watch-pr`）。review
   節點需要的五件事全都屬於後者：**獨立於寫程式的 agent**、**穩定的關卡訊號**、**跨輪狀態**、**結論不明確時不能
   算通過**、**換模型後能證明沒退步**。skill 只能靠模型自律做到這些，reviewstuff 用程式保證（§4.1「在 AI 工廠中的位置」）。
3. **剩下沒被滿足、而且 reviewstuff 現有地基剛好對得上的區塊有四個**，都是 review 節點的必要條件：
   - **本機優先、模型中立的 review engine**：託管服務不讓你選模型、不支援 ZDR/HIPAA/CMEK、只支援 GitHub；
     harness 內建 review 綁定自家模型。需要本地模型、GitLab/Gerrit、自架或受管制環境的團隊沒有好選項。
   - **給 agent 迴圈用、會收斂的 reviewer**：agent 寫 → review → 修的迴圈需要穩定的 machine contract、
     跨輪次的 finding 身分、輪數上限、只看新 diff、不重複回報。Claude Code 團隊自己踩過「一個 PR 被 agent
     來回改了 50 次以上」的坑；本機的 `/code-review` 沒有跨輪狀態。
   - **可量測的 reviewer**：每次改 prompt、模型、規則都能用自己的 incident/revert 案例重新評分。
     業界最佳實踐明確要求這件事，但沒有任何開源 review 工具內建。
   - **幫開發者維持對產品的理解**：AI 寫的 code 越多，開發者越讀不完每一行，久了會失去對產品的掌控。
     現有 reviewer 只回答「有沒有 bug」，不回答「AI 改了什麼、產品現在變成怎樣、我該看哪裡」（§4.7「幫開發者維持對產品的理解」）。
4. **一句話定位：** reviewstuff 是 **AI 工廠裡的 review 節點**：本機優先、模型中立、內建評測，讓 skill、
   編排器或 CI 呼叫，回傳可信的結論並保存跨輪狀態；也幫監督工廠的人看懂工廠改了什麼。它不是 PR 介面、不是編排器，
   也不做 merge 決策。
5. **這是定位收斂，不是轉向。** 2026-11-08 版已經把 reviewstuff 定為「別人呼叫的引擎」，§5（產品架構）的管線、
   finding schema、收斂、gate 政策、eval 都是節點需要的介面，照樣沿用。改變的是優先順序：介面契約（輸入、
   JSON、exit code、重跑結果一致）先於 review 品質；主要使用者從「在 harness 裡的開發者」改為「呼叫它的 skill、
   編排器與 CI」；個人臨時 review 讓給 skill。
6. **現有程式碼地基保留**（git、config、privacy、engine 抽象），**review 核心重做**，
   **plans 全部依本文件重新規劃**。

---

## 1. 參考資料

| 類別 | 來源 | 讀了什麼 |
|---|---|---|
| 實務文章 | [How the Claude Code team does code review（Addy Osmani）](https://x.com/addyosmani/status/2114604912520921136) | 六層防線、收斂、評測、人類角色 |
| 實務觀點 | [poteto：formal methods 與 statechart](https://x.com/poteto/status/2118416074601545968)、[statechart companion skill](https://x.com/poteto/status/2113398433977659654)、[「不需要 software factory」](https://x.com/poteto/status/2118613050462728659) | 分層驗證、在意圖層級 review、確定性優先 |
| 產品文件 | [Claude Code Review](https://code.claude.com/docs/en/code-review)、[Customize（REVIEW.md）](https://code.claude.com/docs/en/code-review-customize)、[Pull requests（severity、re-review）](https://code.claude.com/docs/en/code-review-pull-requests)、[本機 /code-review](https://code.claude.com/docs/en/code-review-local) | 託管服務與本機指令的完整行為 |
| 原始碼 | Codex（`codex-rs` review task 與 rubric）、Claude Code `code-review` / `pr-review-toolkit` plugin、[Alibaba OCR](https://github.com/alibaba/open-code-review)、[Qodo PR-Agent](https://github.com/qodo-ai/pr-agent)、[Shippie](https://github.com/mattzcarey/shippie)、[pstack](https://github.com/cursor/plugins/tree/main/pstack)（獨立使用的同步 mirror：[backnotprop/pstack](https://github.com/backnotprop/pstack)）、[T3 Code](https://github.com/pingdotgg/t3code)（`.macroscope/`、`.coderabbit.config.ts`、`evals/`、review comment UX） | 架構、context 策略、finding schema、驗證、預算、評測 |
| 工作流程 | pstack guide（`docs/guide/01`–`10`）與 skill：`interrogate`、`blast-radius`、`statechart`、`create-formal-verification-skill`、`maintain-formal-verification-skill`、`correct`、`poteto-mode` 的 `autopilot-full` 與 `babysit` playbook | 證據要求、丟棄理由、驗證與程式碼的同步、深層驗證的使用時機、工廠流程中的驗證分工 |
| 工作流程 | [tstack](https://github.com/t3dotgg/tstack)：`sol-loop`、`council`、`full-send`、`babysit-pr`（含 `pr-wait` script） | 多輪 review 的預算與記錄、防止範圍擴大、工廠流程中 skill 與 script 的分工 |

不採用任何第三方 benchmark 數字作為依據；品質判斷一律等自己的 eval（§7「如何確認方向是對的」）。

---

## 2. 2026 年 code review 最佳實踐

以下每一條都至少有兩個獨立來源支持，括號內是來源。

### 2.1 角色：review 是分層防線中的一層

- **review 不是唯一關卡。** Claude Code 團隊用六層：作者端驗證 → 每個 PR 的 AI review → 可擋的
  security review → CI → 依風險分級的人類核准 → merge queue/feature flag/分階段發佈，最後是快速 rollback。
  poteto 的說法一致：型別與 lint 等約束、測試與 eval 等經驗驗證、必要處的形式驗證，「各自都抓不完，疊起來才夠」。
  （Addy、poteto）
- **驗證先於 review。** 先要求 agent 交出「跑得出來的結果」，再用新的 context review diff。
  Boris Cherny 估計驗證流程能讓輸出品質提升 2–3 倍。pstack 更極端：沒實際跑過的 finding 一律不報。
  （Addy、pstack `interrogate`）
- **確定性優先，token 花在刀口上。** 能用規則、型別、lint 擋的就不要用 LLM；重複出現的 finding
  要回頭變成 lint、文件或規則。（poteto、Addy「fix it at the source」、pstack `correct`）

### 2.2 流程：Find → Verify → Rank → Post

- **多個 finder 平行找，再獨立驗證。** Claude Code Review 的四階段是 Find（多 agent 平行）→ Verify
  （過濾 false positive，內部用投票）→ Rank（去重、依嚴重度排序）→ Post。Claude plugin 是每個 finding
  一個驗證 agent；OCR 有獨立的 filter 步驟；pstack 重跑每個 finding 的指令，並用不同模型家族當評審。
  （Claude Code Review、Claude plugin、OCR、pstack）
- **平行化要切對單位。** OCR 依檔案分組、各組平行；Claude 依審查角度拆 agent。沒有任何工具以
  hunk 為單位截斷；會處理大小的工具都以**整個檔案**為最小單位。（OCR、PR-Agent、Claude）
- **依風險調整深度。** Quick / Standard / Deep 三檔；風險由**變更內容**決定，不由作者決定；
  有些路徑（CI workflow、auth、billing）永遠要求更高標準。（Claude Code Review、Addy、Macroscope approvability）

### 2.3 Context：diff 是範圍，不是全部

- **看 diff，也看周邊程式碼與意圖。** 「diff 依整個 codebase 與作者陳述的 PR 意圖來分析」，檢查
  變更是否真的解決問題、是否融入整體系統、是否破壞其他部分。七套工具沒有一套只給模型 diff 前後 3 行。
  （Addy、Claude Code Review、Codex、OCR、PR-Agent、Shippie、pstack）
- **以意圖為判斷基準。** pstack 先用一段話寫出變更意圖，再判斷 finding 是否「破壞意圖」；poteto 用
  statechart 把隱含的狀態機畫出來，讓 review 停在「是否符合意圖」這個較高層次。（pstack、poteto、PR-Agent ticket compliance）
- **repo 自有的 review 規則。** `CLAUDE.md` 當專案 context，`REVIEW.md` 專寫 review 規則：重新定義
  嚴重度、限制 nit 數量、列出不要報的路徑與類別、要求證據。依路徑套用。（Claude Code Review、Codex AGENTS.md、
  OCR rule 檔、Macroscope check-run agents、CodeRabbit path instructions）
- **規則從 base 讀，不從 PR 本身讀。** Claude Code Review 只從受保護的 base/default 分支讀
  `REVIEW.md`，PR 不能放寬自己的審查規則。T3 的 triage skill 也只從可信的 `main` SHA 讀政策。
  （Claude Code Review、T3 contribution-triage）

### 2.4 Finding：少而準、有證據

- **只報這次變更引入的、可行動的正確性問題；沒有 finding 是合法結果。** 過濾風格、lint、CI 已擋的、
  吹毛求疵、依賴未說明假設的臆測。（全部七套工具）
- **既有問題另外標示，不算作者的帳。** Claude Code Review 的三個等級是 🔴 Important、🟡 Nit、
  🟣 Pre-existing。（Claude Code Review、Addy）
- **finding 要有證據。** 至少要有 `file:line` 與觸發情境；更高一級是可重跑的指令。pstack 的
  evidence ladder：你說的 → 指出 `file:line` → 走過失敗路徑 → 實際跑過 → 在執行中的 app 重現。
  （Codex rubric、PR-Agent、Claude「Why this was flagged」、pstack `blast-radius`）
- **報 bug 的類別，不只報一行。** 讓作者一次修完同一類問題，減少來回。（Addy）

### 2.5 迴圈：必須收斂

- **限制輪數，後續只看新 diff，不重複回報。** Claude Code 團隊發現 reviewer 一再標記的內容
  約 59% 其實是第一輪就存在的程式碼；後來改成：三輪後要求作者重新評估做法、之後只 review 新 diff、
  不重複回報、沒有新變更就沿用上次結果。agent 作者處理一個 nit 的成本遠高於人類。（Addy、Claude Code Review re-review）

### 2.6 Gate：reviewer 不做 merge 決策

- **review 不核准也不阻擋；由政策決定。** Claude Code Review 的 check run 一律 neutral，但提供
  機器可讀的嚴重度計數讓 CI 自行決定。Macroscope 的每個 check 可設 blocking 或 neutral。security review
  可以擋。bot 的核准不能算人類核准。（Claude Code Review、Addy、Macroscope）

### 2.7 改進：用自己的資料評測

- **用 incident 與 revert 建 eval，任何 prompt/工具/模型變更都重新評分。** 同時量雜訊：在已知乾淨的
  PR 上跑、記錄人類對每則評論的處理（修了 / 拒絕 / 確認是刻意的 / 無所謂）、追蹤收斂所需輪數。
  （Addy、T3 `evals/`）
- **eval 有 bad 與 guard 兩種 case，以位置命中評分、多次取樣、與 baseline 比較。**
  T3 Code 本身用 CodeRabbit 與 Macroscope 做 review，沒有自己的 review 工具；它的 `evals/` 裡跟 review 有關的只有
  `test-signal`，評測一個自訂的 Macroscope 檢查（`.macroscope/check-run-agents/test-signal.md`）。做法：評論落在目標測試內
  就算抓到；guard case 必須什麼都不說；每個 case 跑 2 次、不一致補第 3 次；與同模型的 baseline 比較；摘要記錄 prompt hash。
  （T3 `evals/`、Addy）

---

## 3. 市場地圖

| 類別 | 代表 | 在哪裡跑 | 模型 | context | 驗證 | 規則 | 跨輪收斂 | 本機/受管制環境 |
|---|---|---|---|---|---|---|---|---|
| 託管 PR 服務 | Claude Code Review、CodeRabbit、Macroscope | 供應商雲端 | 供應商選 | diff＋周邊程式碼 | 有（投票） | REVIEW.md / 設定檔 | 有 | ❌（Claude：不支援 ZDR/HIPAA/CMEK，限 GitHub） |
| harness 內建 | `/code-review`、Codex `/review`、ultrareview | 開發者 session / 雲端沙箱 | 綁自家 | agent 自己讀 repo | Claude 有，Codex 無 | CLAUDE.md / AGENTS.md | ❌ 無跨輪狀態 | 部分 |
| 開源 CLI | OCR、PR-Agent、Shippie | 本機或 CI | 可選 | OCR/Shippie 用 agent，PR-Agent 只用 diff＋函式範圍 | OCR 有 | 各自格式 | ❌ PR-Agent 有部分 | ✅ |
| skill | pstack、tstack、Claude plugin | 開發者 session | 跟 harness；tstack 刻意用別家模型 | agent 讀 repo，pstack 會實際執行 | 有（pstack 最嚴格） | skill 本身 | ⚠️ tstack `sol-loop` 有輪數預算與記錄，但存在 agent context 裡 | 跟 harness |

**觀察：**

- 「跨輪收斂」只有託管服務做得好，本機工具都沒有；skill 能做，但狀態遇到 compaction、換 session 或換 agent
  就會遺失，也沒有穩定的輸出可以當關卡。
- 託管服務的 review 邏輯本身也是 md 檔（Macroscope check-run agent 是帶 frontmatter 的 markdown），它們賣的是
  「可靠地執行這些規則」的平台、強制執行與組織層級的資料累積，不是 prompt。
- 「內建 eval」沒有任何工具提供給使用者；Claude Code 團隊自己另外寫，T3 也為自訂的 Macroscope review 檢查另外寫了 eval。
- 「本機＋模型中立＋有驗證」只有 OCR 接近，但它沒有跨輪狀態、沒有 eval、預設排除測試檔。

---

## 4. reviewstuff 的位置

### 4.1 在 AI 工廠中的位置

**分工原則：需要判斷的節點用 skill，需要確定性的節點用 CLI。** 這是 tstack `full-send` 與 pstack `autopilot-full`
的實際做法。節點符合下列任一條件，才值得做成 CLI：

1. **要當關卡**：結果決定流程往下走還是退回。
2. **要跨輪保存狀態**：狀態不能放在會被壓縮、會換手的 agent context 裡。
3. **要獨立於作者**：寫程式的 agent 不能控制審查它的節點。
4. **要能量測**：換模型或換規則後要能證明品質沒有變差。
5. **要在沒有 agent 的地方跑**：CI、排程。

review 節點五條全中，所以由 reviewstuff 負責；其他節點（寫 code、決定修或駁回、開 PR、盯 CI）交給 skill 與編排器。

| 工廠裡 review 節點需要的 | skill 的做法 | reviewstuff 的做法 |
|---|---|---|
| 不被寫程式的 agent 左右 | 作者自己叫、自己解讀 | 獨立程序；規則從舊側讀，改動不能放寬自己的規則（§5.3「規則系統」） |
| 穩定的關卡訊號 | 自然語言輸出 | `verdict`、`counts`、exit code（§5.4「Finding schema v2」、§5.6「Gate 政策」） |
| 跨輪不重複回報、有上限 | 靠模型維護記錄 | fingerprint 與 `.reviewstuff/` 狀態，由程式數輪數（§5.5「收斂」） |
| 結論不明確不能當通過 | timeout 可能被當成沒問題 | `incomplete` 不算通過 |
| 換模型後能證明沒退步 | 沒有 | eval（§5.8「Eval」） |

**呼叫方式。** skill 或編排器在「寫完、要交差前」呼叫 `reviewstuff review --base main --json`，依 `verdict` 決定修、駁回或往下走；
駁回寫回 reviewstuff 的狀態，下一輪就不會重複回報。迴圈的控制（輪數、何時停）在 reviewstuff 的程式裡，
不開放給呼叫端用參數調整，也不寫在給模型讀的規則檔裡。

**介面契約先於品質。** 節點能不能接進工廠，取決於輸入（diff 範圍、規則檔）、輸出 JSON、exit code、重跑結果一致；
這些要先穩定，review 品質再靠 eval 逐步提升。

### 4.2 在六層防線中的位置

| 層 | 誰在做 | reviewstuff |
|---|---|---|
| 1. 作者端驗證＋新 context review | harness、skill | ✅ **主戰場**：工廠裡的 skill 或編排器在迴圈中呼叫，取得結構化、會收斂的 finding；監督工廠的人用 brief 理解 AI 改了什麼（§4.7「幫開發者維持對產品的理解」） |
| 2. 每個 PR 的 AI review | 託管服務、開源 CLI | ✅ **主戰場**：給不能或不想用託管服務的團隊，在自己的 CI 跑 |
| 3. 可擋的 security review | 託管服務、`/security-review` | ⚪ 用規則與 blocking 政策支援，不另做產品 |
| 4. CI 檢查 | lint、型別、測試 | ⚪ 提供 exit code 與機器可讀輸出，接進既有 CI |
| 5. 依風險分級的人類核准 | branch protection、CODEOWNERS | 🟡 不做核准；提供 brief 與風險訊號，讓人更快做出判斷 |
| 6. merge queue、flag、rollback | 平台 | ❌ 不做 |
| 改進迴圈：incident → eval | 各團隊自己做 | ✅ **差異化**：內建 eval |

### 4.3 目標使用者

1. **呼叫 review 節點的 AI 工廠**：串起寫 → review → 修的 skill（tstack `full-send` 這類）、編排器（T3 Code、
   GitHub Actions、harness 的無頭模式 `claude -p`、`codex exec`）與 CI。它們需要的是穩定的介面，不是聊天式回饋。
2. **不能把程式碼交給託管服務的團隊**：受管制產業、ZDR、自架 Git、air-gapped、只允許本地模型。他們要在自己的
   工廠或 CI 裡放一個 review 關卡，但 CodeRabbit、Macroscope 這類託管服務用不了。
3. **想要可量測、可調校 reviewer 的團隊**：要用自己的 incident 驗證 reviewer 設定的人。
4. **監督工廠、仍想掌握產品的開發者**：大部分 code 由 AI 寫，開發者看懂 AI 剛做了什麼，並持續追上產品在高層次的
   變化（§4.7「幫開發者維持對產品的理解」）。

**不是目標使用者：** 只想在 harness 裡請 AI 再看一眼的個人。skill 加 `REVIEW.md` 或內建的 `/code-review` 已經夠用。

### 4.4 核心價值主張

| 價值 | 為什麼別人沒做好 |
|---|---|
| **獨立於作者的關卡** | skill 由寫程式的 agent 自己叫、自己解讀結果；託管服務獨立，但只在 PR 上跑 |
| **穩定的介面契約** | skill 輸出自然語言；harness 內建 review 沒有機器可讀的結論 |
| **本機優先、模型中立** | 託管服務不給選模型、限 GitHub、不支援受管制設定；harness 綁自家模型 |
| **獨立的第二意見** | 同一個 agent 與模型家族 review 自己寫的程式，盲點相同；pstack 與 show-me-your-work 都要求跨模型家族 |
| **agent 迴圈會收斂** | 本機工具沒有跨輪狀態；skill 的記錄存在 agent context 裡，會遺失；這是 agent 作者最痛的地方 |
| **可量測** | 沒有任何工具內建 eval |
| **一份規則、任何 harness** | 本機 `/code-review` 不讀 `REVIEW.md`，Codex 讀 `AGENTS.md`；reviewstuff 讀同一份規則，不論誰呼叫 |
| **資料流可控** | 預設 local-only、`review.exclude` 排除路徑（M6 排除規則）、`--dry-run-request` 預覽 |
| **不因 AI 寫 code 而失去掌控** | 其他 reviewer 只輸出 finding；PR 摘要只描述單一 PR，不追蹤「我上次看懂之後產品變了什麼」 |

### 4.5 非目標

- PR 介面、inline comment 的 GitHub App、託管服務
- 編排器或 workflow engine：串節點、排程、重試、盯 PR 交給 T3 Code、GitHub Actions、harness 無頭模式與 skill
- 跟 skill 搶「個人臨時請 AI 再看一眼」
- 讓呼叫端用 CLI 參數調整迴圈（輪數上限、停止條件）；迴圈控制由 reviewstuff 的程式決定。輪數上限只能由人寫在
  `.reviewstuff.yaml`，而且一律讀這次變更之前的版本（§5.5「收斂」）
- merge 決策、人類核准流程、merge queue
- 自動修 code（交給呼叫它的 agent）
- 呼叫、偵測或建議任何外部 skill 或工具（pstack、TLA+ 工具、其他 reviewer）。使用者不一定知道它們，它們也可能
  隨時改名或消失。**所有 review 能力都內建在 reviewstuff，依賴一律鎖在 lockfile 裡**；外部專案只當設計參考（§5.10「借鏡 pstack 一覽」）。
- 要求使用者另外安裝執行環境（Java、mise、外部 CLI）
- 讓使用者另外撰寫或維護規格（TLA+ spec、驗證宣告）
- 產生並寫入 repo 的文件或 wiki，或要求使用者維護架構文件；理解相關的輸出一律從程式碼與 git 歷史推導、可重建（§4.7「幫開發者維持對產品的理解」）
- codebase 問答聊天（呼叫 reviewstuff 的 harness 已經能做）
- review 沒有程式碼的抽象計畫或設計文件（pstack：對抽象計畫做對抗式 review 只會想像出不會發生的風險，先用 prototype 回答問題）
- 成本報表

### 4.6 內建的狀態機行為檢查（`deep`）

**想法來源。** poteto 用 statechart 把 AI 寫的大量程式碼縮成一張狀態圖，在「行為是否符合意圖」這個層次 review，
藉此找到很多 bug。reviewstuff 把這個想法內建，不需要使用者寫 spec、裝工具或知道任何 skill。

**什麼時候觸發。** 只在 `deep` 檔位，而且 Find 階段判斷該組程式碼含狀態機類邏輯時：產品流程（結帳、onboarding、
離線同步、遊戲關卡）、job 或訂單生命週期、協定、重試／lease／lock。純資料轉換、CRUD、樣式與小修不觸發。
`quick` 與 `standard` 遇到這類變更時，只在 report 的 `recommendedTier` 建議改用 `deep` 重跑，不提任何外部工具。

**怎麼做。**

1. **抽取**：模型分別從舊側與新側程式碼抽出狀態與轉換。每一條轉換都要附 `file`、行範圍與逐字 snippet，
   由程式比對確認真的存在；對不到程式碼的轉換直接丟棄。
2. **差異**：程式計算新增、刪除、改變的狀態與轉換，輸出 before／after 的 Mermaid 圖與變更清單。
3. **確定性圖檢查**：用 TypeScript 檢查新圖的結構問題，例如走不到的狀態、進去出不來的非終止狀態、
   新狀態沒有出口、重試迴圈沒有上限。命中就產生 finding，證據等級為 `traced`。
4. **對照意圖**：人或 agent 拿差異圖對照 report 的 `intent`，判斷行為改變是否是作者想要的。

**限制要寫在 report 裡。** 圖是從程式碼推導的，沒有經過窮舉的 model checking，可能漏抽。沒有 finding 不代表流程正確。

**之後的選項：內嵌 model checker。** 若 eval 顯示圖檢查不夠，可以把抽出的模型交給**內嵌、鎖定版本**的 model checker
做窮舉檢查與反例路徑。候選是純 TypeScript 的 tla-ts（不需要 JVM，但目前 0.0.x，採用前要先和 TLC 的結果交叉比對）。
不論採用哪個，都必須是 reviewstuff 的 dependency，不能要求使用者安裝任何東西。

**採用門檻。** 這整個能力要在 eval 的狀態機類 bug case 上，證明 `deep` 加上行為檢查的 recall 高於不加，才會出貨。

### 4.7 幫開發者維持對產品的理解

**問題。** AI 寫 code 變快之後，瓶頸變成人能不能看懂改動（Addy、poteto）。開發者讀不完每一行，久了只知道
「功能有了」，卻不知道產品現在怎麼運作、AI 順手改了什麼。review 除了回答「有沒有 bug」，也要回答
「我還掌握這個產品嗎」。

**原則。**

- **推導，不維護。** 全部從程式碼與 git 歷史推導，使用者不寫、不維護任何文件。唯一的狀態是「上次看懂到哪個 commit」。
- **每句話都有出處。** brief 的每一項都附 `file`、行範圍與逐字 snippet，由程式比對確認；對不到程式碼的項目直接丟棄，
  和 finding 同一套機制。
- **確定性先行。** 結構變化由程式計算；LLM 只負責分組、排序與用高層次的語言敘述。
- **不影響 gate。** brief 不是 finding，不改 verdict、counts 或 exit code。

**每次變更：change brief。** `reviewstuff review` 的 report 附上 `brief`（§5.4「Finding schema v2」），也可以單獨跑 `reviewstuff brief`。

| 區塊 | 內容 | 產生方式 |
|---|---|---|
| **意圖與落差** | 用一段話重述意圖；列出跟意圖無關的改動，例如 AI 順手改的設定、多加的依賴、刪掉或放寬的測試 | 依賴與測試變化是確定性；其餘由 LLM 在 Find 的同一個 request 產出 |
| **結構變化** | 新增或移除的模組與進入點、公開 API／export 簽章、資料 schema 與 migration、設定與環境變數、依賴、新的對外呼叫（網路、檔案、子行程） | 確定性為主 |
| **閱讀地圖** | 依關注點分組並排出閱讀順序（核心改動 → 呼叫端 → 測試）；機械性改動（改名、搬移、純格式、產生的檔案）標為可略讀 | 可略讀由確定性判斷（`git diff -M`、`-w`、`--color-moved`、產生檔規則）；分組可用 LLM |
| **注意力清單** | 依風險排序的「先看這裡」，每項附理由：公開契約、schema、權限、並行、設定 | 規則與路徑，LLM 補理由 |
| **影響範圍** | 改到的 symbol 有多少呼叫端；哪些改到的函式沒有任何測試碰到 | 確定性（沿用 Context 階段的 symbol 與測試對應） |
| **待確認問題** | 不確定的地方寫成問題（「這裡移除了重試，是刻意的嗎？」），不硬寫成 finding | LLM |
| **行為差異圖** | 流程類改動的前後狀態圖 | 只有 `deep`（§4.6「內建的狀態機行為檢查」） |

不增加依序執行的 LLM 階段：LLM 部分和 Find 同一個 request，其餘是確定性計算。`quick` 只產生確定性部分，
因為它主要給 agent 迴圈用。

**跨變更：追上進度。**

- `reviewstuff brief --since <ref>`：把一段範圍內的所有 commit 彙整成高層次摘要：產品多了或少了什麼能力、
  有哪些結構變化、哪些流程改了、哪些地方改動最頻繁。
- `reviewstuff ack`：標記「到這個 commit 我已經看懂了」，記在 `.reviewstuff/`。`reviewstuff brief --since-ack`
  從這個 checkpoint 開始彙整。
- 每個 commit 的摘要以 SHA 快取在 `.reviewstuff/`，只有新的 commit 需要呼叫模型；彙整時只讀摘要與確定性的結構變化，
  不重讀整段 diff。快取遺失可以重建。

**輸出。** 終端 Markdown、`--json`，以及 `--html` 產生一個本機單一 HTML 檔（含行為差異圖）。CI 可以把它存成
artifact；要不要貼到 PR 由使用者的 CI 決定，reviewstuff 不做 PR 介面。

**之後的選項：產品地圖。** 從程式碼推導整個 repo 的高層次地圖（模組、責任、進入點、主要流程），讓追進度以
「地圖哪裡變了」呈現。等 change brief 和追進度在 dogfood 中證明有用再做。

**怎麼評測。**

- **意圖落差**：在 eval case 中故意混入無關改動，量 brief 能否列出。
- **可略讀誤判**：把邏輯改動標成可略讀的次數必須為零。這是最危險的錯誤，因為它會讓人略過真正的改動。
- **出處有效率**：每一項都對得到程式碼，確定性檢查。
- **結構變化完整度**：用固定的 fixture 做確定性測試。
- **是否真的幫助理解**：靠 dogfood（§7.1「成功條件」）。

**參考來源。** pstack `in-your-own-words`（重述意圖）、`show-me-your-work`（Attention 段落）、`blast-radius`、
`teach`／`how`（用高層次語言解釋）；poteto（縮小要 review 的範圍）；PR-Agent `/describe` 的 walkthrough 與
ticket compliance；Macroscope approvability。全部由 reviewstuff 自己實作（§4.5「非目標」）。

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
| **Select** | 排除 binary、lockfile、generated、vendor、過大檔案、`.reviewstuff.yaml` 的 `review.exclude`；每個排除都寫入 coverage 並附理由 | 確定性 | OCR、PR-Agent、Macroscope ignore |
| **Plan** | 以**整個檔案**為單位分組；依風險排序（路徑規則＋變更類型）；決定每組深度 | 確定性為主，可選 LLM 分組 | OCR、Addy 風險分級 |
| **Context** | 函式範圍（`-W`）、小檔整份、變更 symbol 的定義與呼叫端、對應測試、**意圖**（commit message、`--intent`）、適用的規則 | 確定性（quick/standard）；有上限的 agent（deep） | Addy、PR-Agent、OCR、pstack |
| **Find** | 每組一個 request，**平行執行**；同一個 request 也產出 brief 的意圖落差、注意力理由與待確認問題（§4.7「幫開發者維持對產品的理解」） | LLM | OCR、Claude |
| **Verify** | 每組一次獨立驗證；可指定不同模型家族。保留條件：問題成立**而且**破壞陳述的意圖或違反規則；同根因的合併；被丟掉的候選記錄理由 | LLM | Claude Code Review、OCR、pstack `interrogate` |
| **Rank** | 去重、分成 Important / Nit / Pre-existing、套用 nit 上限、依規則調整嚴重度；Important 至少要有 `cited` 證據，否則降級；判斷是否建議改用 `deep`（`recommendedTier`） | 確定性＋規則 | Claude Code Review、pstack |
| **Converge** | 對照上一輪：新增 / 仍未解 / 已修 / 已駁回；計算輪數 | 確定性 | Addy、Claude re-review |
| **Output** | JSON report、人類可讀報告與 brief、exit code、給 agent 的格式 | 確定性 | Claude check run、T3 ReviewCommentContext |

### 5.2 檔位：速度與品質的取捨

總耗時主要取決於**必須依序完成的 LLM 階段數**，平行的呼叫不會增加總耗時。

| 檔位 | Context | Find | Verify | 依序階段 | 服務的情境 | 能否當作「做完了」 |
|---|---|---|---|---|---|---|
| `quick` | 確定性擴充 | 各組平行 | ❌ | 1 | Agent 邊寫邊檢查 | 不能（`final: false`） |
| `standard`（預設） | 確定性擴充 | 各組平行 | 每組一次 | 2 | Agent 交差前的關卡、接手 AI 的成果、團隊 PR 的 CI review | 能 |
| `deep` | ＋有輪數上限的 agent（read、grep），記錄讀過哪些檔案 | 各組平行；含狀態機邏輯的組另做行為檢查（§4.6「內建的狀態機行為檢查」） | 每組一次，可跨模型家族 | 2（agent loop 內多輪） | 改到關鍵流程 | 能 |

誰選檔位：`quick` 由 agent 依 agent 使用說明選；`standard` 是 agent 交差前、開發者手動與 CI 的預設；`deep` 由路徑規則
自動升級，或開發者看到 `recommendedTier` 後決定。pre-commit、pre-push 沒有對應情境，不另外設計（情境文件 §4.2「三個檔位」）。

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

interface ReviewReportV10 {
  verdict: "no-issues" | "issues-found" | "incomplete"
  tier: "quick" | "standard" | "deep"
  final: boolean           // 能否當作「做完了」的依據；quick 一律 false
  intent: string           // 本次 review 理解到的變更意圖
  counts: { important: number; nit: number; preExisting: number; dismissed: number }
  round: number            // 這是第幾輪
  roundLimitReached: boolean  // 達到輪數上限仍有未解決的 finding；呼叫端應停下來交給人，不再修
  findings: ReviewFindingV2[]
  dropped: Array<{         // Verify 丟掉的候選；人類報告預設只顯示數量，--verbose 與 JSON 顯示全部
    title: string
    file: string
    reason: "unanchored" | "duplicate" | "not-reproducible" | "does-not-break-intent" | "out-of-scope" | "rule-excluded"  // unanchored：snippet 在 diff 中找不到或不只一處
    detail: string
  }>
  recommendedTier?: {      // quick/standard 判斷需要更深的檢查時，建議用 reviewstuff 自己的 deep 重跑
    tier: "deep"
    paths: string[]
    reason: string         // 例如「新增了付款逾時的狀態轉換」「Important finding 只有 cited 證據」
  }
  behavior?: Array<{       // 只有 deep 的狀態機行為檢查會產生（§4.6「內建的狀態機行為檢查」）
    name: string           // 流程名稱，例如 "checkout"
    before: string         // Mermaid
    after: string          // Mermaid
    changes: Array<{
      change: "added" | "removed" | "changed"
      from: string
      to: string
      event: string
      file: string
      startLine: number    // 由 snippet 比對算出
      endLine: number
      snippet: string
    }>
    derived: true          // 提醒讀者：從程式碼推導，未經窮舉檢查
  }>
  brief?: {                // 給人看的理解輔助（§4.7「幫開發者維持對產品的理解」）；不影響 verdict 與 counts
    offIntent: Array<Anchor & { reason: string }>   // 跟意圖無關的改動
    structural: Array<Anchor & {
      kind: "module" | "api" | "schema" | "config" | "dependency" | "external-call" | "test"
      change: "added" | "removed" | "changed"
      summary: string
    }>
    readingOrder: Array<{ group: string; files: string[]; skim: boolean; reason: string }>
    attention: Array<Anchor & { reason: string }>
    impact: Array<Anchor & { symbol: string; callers: number; tested: boolean }>
    questions: Array<Anchor & { question: string }>
  }
  coverage: ...            // 沿用現有 coverage，每個排除都有理由
}

type Anchor = { file: string; startLine: number; endLine: number; snippet: string }  // 行號由 snippet 比對算出
```

設計理由：

- `snippet` 由模型逐字引用，行號由程式碼計算，避開模型算不準行號的弱點（OCR、T3）。
- `fingerprint` 讓下一輪辨識同一個問題，實現「不重複回報」（Addy）。
- `verdict` 與 `counts` 讓 CI 直接決定 gate，不必解析 findings（Claude check run 的嚴重度計數）。
- `roundLimitReached` 讓 AI 工廠不必自己數輪數；`counts.dismissed` 讓寫程式的 agent 用 dismiss 混過關卡時，人事後看得到
  （情境文件 §3.11「沒人盯的 AI 工廠」）。
- `final` 讓 agent 不必自己判斷檔位的效力：`quick` 的結果只是回饋，不能拿來宣告完成（情境文件「Agent 邊寫邊檢查」）。
- `intent` 讓人類一眼確認 reviewer 有沒有理解對（pstack、poteto）。
- `dropped` 讓「被過濾掉什麼、為什麼」可稽核，使用者能推翻判斷，也能拿來調 eval（pstack `interrogate` 的 Dropped 段落）。
- `recommendedTier` 把「這裡需要更深的檢查」與「這裡有 bug」分開，避免用 finding 表達不確定；建議的永遠是
  reviewstuff 自己的檔位，不是外部工具。
- `behavior` 讓人用一張差異圖確認流程改變是否符合意圖，縮小要逐行讀的範圍（§4.6「內建的狀態機行為檢查」）。
- `brief` 和 findings 分開：理解輔助不會被當成問題，也不會影響 gate；每一項都用和 finding 相同的 `Anchor` 確認出處（§4.7「幫開發者維持對產品的理解」）。

### 5.5 收斂（agent 迴圈）

- 每次 review 在 `.reviewstuff/` 記錄本輪的 fingerprints、狀態、scope 端點與輪數。這取代舊的
  session/query/repair-prompt 規劃，只保留收斂需要的最小狀態。
- **第二輪起預設只 review 自上一輪以來的新 diff**；未變動的 open finding 直接沿用，不重新產生。
- **不重複回報**已駁回的 finding。駁回方式是 `reviewstuff dismiss <id> --reason "..."`，或由 agent 寫入同一份狀態。
- **輪數上限**（預設 3，不開放 CLI 參數調整）：可以在 `.reviewstuff.yaml` 的 `review.maxRounds` 設定，但和規則檔一樣
  一律從這次 review 的**舊側**讀（§5.3「規則系統」），寫程式的 agent 無法在同一個 diff 裡放寬自己的上限。達到上限仍有未解決的 finding 時，report 的 `roundLimitReached` 為 `true`，
  呼叫端應停下來交給人重新評估做法，而不是繼續修或繼續挑新問題。
- **跨輪狀態以 branch 為鍵**，存在所有 worktree 共用的位置，讓 AI 工廠換 agent 或換 worktree 也接得上
  （情境文件 §6「待決定的問題」第 4 點，實作前先 dogfood 確認）。
- 沒有新變更時直接回傳上一輪結果，不呼叫模型。

### 5.6 Gate 政策

- reviewstuff 不核准也不阻擋，只輸出 verdict 與 counts。
- exit code 契約（情境文件 §3.11「沒人盯的 AI 工廠」）：

  | exit code | 意思 |
  |---|---|
  | `0` | 結論可信，沒有達到門檻的 finding |
  | `1` | 結論可信，有達到門檻的 finding（`--fail-on important` 或規則中的 blocking 類別） |
  | `2` | 沒有可信的結論：`incomplete`、設定錯誤、執行失敗、usage error |

  預設沒有門檻，所以 findings 不影響 exit code；`incomplete` 一律是 `2`，不會因為沒設門檻而變成 `0`。
- Pre-existing 永遠不觸發 gate。
- 沒有設定 engine 時直接報錯（exit `2`），不會默默改用 fake engine。fake engine 只認得測試用的標記，對真實程式碼一律回報「沒有 finding」，默默使用它等於讓沒設定好的工廠永遠通過。fake 只能用 `--engine fake` 明確指定，供測試使用。
- 無法完成（timeout、coverage 不完整）時 verdict 為 `incomplete`，不得被當作「沒有問題」（Claude 的「缺少計數行就視為沒有結論」）。

### 5.7 Privacy

- `quick` / `standard`：送出的內容完全由程式碼事先組好，`--dry-run-request` 能精確預覽，維持現有承諾。
- `deep`：agent 會讀額外檔案。用本地模型時資料不離開本機；用雲端模型時必須 `cloud-allowed`，並在 report
  記錄讀過的每個檔案（從「送出前預覽」改為「送出後可稽核」）。所有讀取都經過相同的排除規則。
- **不偵測也不遮蔽密鑰（2026-12-30 決定）。** 使用者直接請 AI review 時，AI 一樣會讀到這些內容；先遮掉反而讓
  reviewer 看不到「密鑰寫死在程式碼裡」這種問題。review 範圍內的內容照原樣送出，不想送出的路徑由專案寫在
  `review.exclude`（M6 排除規則），沒有內建的秘密路徑清單。

### 5.8 Eval（先作為內部工具，證明有用再開放給使用者）

- **分兩階段。** 先做 reviewstuff 開發用的內部 harness（Eval 地基（M2）），設計成之後可以直接開放；使用者指令
  `reviewstuff eval` 等 dogfood 時真的會在自己的 repo 上用 `eval add --from-fix` 再出貨（情境文件 §5「先用 prototype 驗證的情境」）。
- **為什麼要開放給使用者。** 託管服務由供應商調整 reviewer，不需要給使用者 eval；reviewstuff 讓使用者自己選模型、寫
  REVIEW.md 規則，調整的人是使用者，需要量的也是使用者。T3 為自訂 review 檢查另外寫 eval 就是例子（§2.7「改進：用自己的資料評測」）。
- **為什麼不直接出貨。** 使用者端有三個未解的風險：個人專案修 bug 的 commit 少，十幾個 case 的波動可能比模型之間的差距大；
  修 bug 的 commit 常混有其他改動，`--from-fix` 自動取得的目標位置可能不準；每個 case 跑 2 到 3 次，成本與耗時都不低。
- `reviewstuff eval`：在使用者自己的 repo 上評測目前的 reviewer 設定。
- **Case 來源：**
  - `reviewstuff eval add --from-fix <sha>`：把一個修 bug 的 commit 轉成 case，修之前的版本是 bad case，
    修改的位置是目標。
  - 也可以從 revert 建立 case。
  - guard case：已知乾淨的變更，必須零 Important。
- **評分：** finding 落在目標行範圍 ±2 行即算命中（reviewstuff 自訂的容許範圍，不是沿用 T3）；guard 必須零 Important；每個 case 取樣 2 次、不一致補第 3 次。
- **指標：** recall、guard 的 false-positive rate、收斂所需輪數、總耗時。
- **比較：** 與 baseline 比較，摘要記錄 prompt、規則與模型的 hash。
- reviewstuff 本身的開發也用同一套 harness，任何 prompt、模型、規則變更都要重新評分。
- **brief 的評分：** 混入無關改動的 case 量意圖落差的命中率；「邏輯改動被標成可略讀」必須為零；出處有效率（§4.7「幫開發者維持對產品的理解」）。
- **重複類別回饋（之後）：** 同一個 `bugClass` 在不同 review 中出現兩次以上，report 提示把它變成 lint、型別或規則，
  並用 `eval add --from-fix` 證明新檢查能抓到過去那次錯誤（pstack `correct`：出現兩次才算一類，新檢查要在真實的舊錯誤上失敗）。

### 5.9 整合介面

| 介面 | 給誰 |
|---|---|
| `reviewstuff init` ＋ agent 使用說明（寫入 AGENTS.md 前先問） | 第一次使用；讓 agent 知道何時用 `quick`、何時用 `standard`、超過輪數上限時停下來 |
| CLI ＋ `--json` | CI、腳本 |
| `reviewstuff brief`、`ack`（終端 Markdown、`--html`、`--json`） | 開發者自己：看懂這次改動、追上產品進度（§4.7「幫開發者維持對產品的理解」） |
| agent 格式輸出（finding 帶路徑、行範圍、snippet、body） | 任何 harness 的 agent |
| Claude Code / Codex skill 範本 | 讓 agent 在迴圈中正確呼叫並處理收斂訊號；由 reviewstuff 隨版本發佈，只呼叫 reviewstuff 本身 |
| GitHub Actions / GitLab CI 範例 | 第 2 層的 PR review |
| MCP server | 之後再評估 |

CLI 本身要讓 agent 好用（pstack guide「build the lever」列的特質）：少數幾個能組合、各自做實事的指令；
有副作用的動作提供 `--dry-run`；錯誤訊息說明下一步該做什麼；完整的 `--help`；機器可讀的 JSON 輸出。

### 5.10 借鏡 pstack 一覽

| pstack 的做法 | 出處 | 放進 reviewstuff 的位置 |
|---|---|---|
| 先用一段話寫出意圖，finding 要破壞意圖才算 | `interrogate`、`in-your-own-words` | `intent` 欄位、Verify 保留條件（§5.1「管線」、§5.4「Finding schema v2」） |
| 沒被證明的 finding 丟掉，並列出丟掉的數量與理由 | `interrogate` Dropped | `dropped` 欄位（§5.4「Finding schema v2」） |
| 證據階梯：說法 → `file:line` → 走過路徑 → 實際執行 → 在 app 重現 | `blast-radius`、`prove-it-works` | `evidence.level`；Important 至少 `cited`（§5.1「管線」、§5.4「Finding schema v2」） |
| 判斷的 agent 不是寫的 agent；評審用不同模型家族 | `arena`、Shipping playbook | Verify 可指定不同模型家族（§5.1「管線」） |
| 狀態機類邏輯畫成圖，在意圖層級 review | `statechart`、poteto | `deep` 內建的行為差異圖與圖檢查（§4.6「內建的狀態機行為檢查」） |
| 同類錯誤出現兩次就變成自動檢查，並證明它抓得到舊錯誤 | `correct` | 重複類別回饋（§5.8「Eval」） |
| 報告最後告訴人「先看這幾個地方」 | `show-me-your-work` | brief 的注意力清單（§4.7「幫開發者維持對產品的理解」） |
| 改到的東西會影響誰、有沒有測試碰到 | `blast-radius` | brief 的影響範圍（§4.7「幫開發者維持對產品的理解」） |
| 用對方聽得懂的高層次語言解釋改動 | `teach`、`how`、`in-your-own-words` | change brief 與 `brief --since`（§4.7「幫開發者維持對產品的理解」） |
| 無法驗證時說 inconclusive，不給沒有證據的自信結論 | pstack guide 06「Verify and ship」 | `verdict: "incomplete"`（§5.6「Gate 政策」） |
| 不 review 沒有程式碼的抽象計畫 | pstack guide 04「Design」、10「Recipes and pitfalls」 | 非目標（§4.5「非目標」） |
| agent 好用的 CLI 特質 | pstack guide 06「Verify and ship」 | §5.9「整合介面」 |

**不借鏡的部分：**

- 每個 finding 都要實際執行才保留：太慢，也需要可執行環境。reviewstuff 只在 `deep` 的未來選項考慮（§8「待決定的問題」第 2 點）。
- 任何形式的外部連結：不呼叫、不偵測、不在 report 中建議 pstack 或其他 skill，也不讀它們產生的檔案。
  pstack 只是設計參考，借來的做法都由 reviewstuff 自己實作（§4.5「非目標」）。
- 使用者維護的 TLA+ spec 與驗證宣告：只有少數團隊會寫，還要隨檔案搬移持續維護，不符合「內建、免設定」。

---

## 6. 從現況到藍圖

### 6.1 保留

- git 層、scope 收集、diff parser
- config 載入與優先順序
- privacy 決策、`--dry-run-request`
- engine 抽象與 Codex CLI engine
- coverage 概念（每個跳過都有理由）

### 6.2 重做

| 現況 | 改成 |
|---|---|
| `--unified=3`，只給 diff | 確定性 context 擴充＋意圖＋規則 |
| 單一 request，按字母輪流挑 hunk 截斷 | 以整檔為單位分組，平行多 request |
| 一句話的 prompt | 依 §2.4「Finding：少而準、有證據」寫成的 rubric＋repo 規則 |
| `ReviewFindingV1`（單一 line、message） | `ReviewFindingV2`（§5.4「Finding schema v2」） |
| 無驗證 | Verify 階段 |
| `workload: light/standard` 只調預算（已於 2026-11-30 移除） | `quick/standard/deep` 三檔 |

### 6.3 現有 plans 的處置（2026-11-30）

| 處置 | Plans |
|---|---|
| 已完成 | 053（diff 過大只跳過該檔，2026-11-30）、032（exit code 契約與 `--fail-on`，2026-11-30）、057（report 與 finding 契約 v2，2026-11-30）、058（Codex CLI engine，2026-11-30）、020（`--base` 從 merge-base review 到工作樹，2026-11-30） |
| 沿用 | 025、024（排除）、054、055（engines）、038、039、045、046（上手與文件） |
| 改寫 | 056 依 §5.8「Eval」改為內部 harness |
| 新增 | 059（跨輪狀態）、060（`dismiss`）、061（迴圈 skill） |
| 刪除 | 019（`--from`）、021（由 `--base` 涵蓋）、022（自動推斷 base）、023（`--path`）、048（`config show`）：沒有情境支撐 |

### 6.4 新 roadmap

| Milestone | 內容 | 完成時可觀察的狀態 |
|---|---|---|
| **M1 本機迴圈** | 單檔過大只跳過該檔；exit code 契約（§5.6「Gate 政策」）與 `--fail-on`；report 外層與 finding 契約一次定義完整（`verdict`、`tier`、`final`、`round`、`roundLimitReached`、`counts` 含 `dismissed`、finding 的 `fingerprint`、`snippet`、`status`），行號由 snippet 算出；Codex CLI engine（只使用本機 ChatGPT 登入）；`--base` 從 merge-base review 到工作樹；跨輪狀態（以 branch 為鍵、所有 worktree 共用）、輪數上限、沒有新變更時沿用結果；`dismiss`；隨 reviewstuff 發佈的迴圈 skill 與 `AGENTS.md` 段落 | 在本機用 Codex 訂閱，coding agent 依 skill 跑「寫 → review → 修」的迴圈；只靠 exit code 與 JSON 分支；輪數有上限；換 agent 或 worktree 接得上 |
| **M2 Eval 地基** | 內部 eval harness（之後開放的 `reviewstuff eval` 共用同一套）、`--from-fix` 建 case、bad/guard 種子 case、baseline 比較 | 能對現行 reviewer 量出 recall、guard FP、耗時，並存下第一份 baseline |
| **M3 Review 核心 v2** | rubric、規則載入（REVIEW.md/AGENTS.md，從舊側讀）、整檔分組＋平行、確定性 context＋意圖、第二輪起只送新 diff | eval 數字相對 M2 的 baseline 有改善 |
| **M4 驗證與分級** | Verify 階段（意圖保留條件、`dropped`）、Important/Nit/Pre-existing、Important 需證據、去重、nit 上限、`quick` 檔位 | guard FP 下降，recall 不退步 |
| **M5 模型中立** | 本地 OpenAI-compatible、Anthropic API；Verify 可用不同模型家族 | 在 `local-only` 預設下可做完整 review；有非 OpenAI 的第二意見 |
| **M6 排除規則** | 集中化 skip policy、`review.exclude` | 每個排除都由同一套 policy 決定並寫入 coverage |
| **M7 理解** | change brief（確定性：結構變化、可略讀、影響範圍；LLM：意圖落差、注意力理由、待確認問題）、`brief --since`、`ack`、commit 摘要快取、Markdown／HTML 輸出 | 可略讀誤判為零；dogfood 時只讀 brief 就能說出這段期間 AI 改了什麼 |
| **M8 上手與文件** | `init`、CI 範例、human report 呈現、privacy／security 與安裝文件 | 新使用者與一條 CI pipeline 照文件就能用 |
| **M9 Deep** | 有上限的 agent context、讀檔紀錄、依路徑自動升級、`recommendedTier`、狀態機行為檢查（實驗，§4.6「內建的狀態機行為檢查」） | 高風險路徑的 recall 在 eval 上優於 `standard`；行為檢查只有在狀態機類 case 上提高 recall 才保留 |

順序理由：

- **本機迴圈（M1）最先。** 介面契約先於品質（§0 第 5 點），而且只有迴圈真的跑起來，之後的每一步才能用真實的 AI 工廠流程
  dogfood。M1 只做最小的收斂（輪數、fingerprint、沿用結果、`dismiss`）；「只送新 diff」依賴 M3 的整檔分組，留到 M3。
- **本機迴圈（M1）沿用 Codex CLI 的 ChatGPT 登入。** reviewstuff 整理 diff、控管審查範圍，在確認登入方式與雲端傳送許可後才把內容送給 Codex。無法使用訂閱時就停止，不會切換到 API 金鑰。
- **排除規則（M6）提前到剩餘的本機迴圈（M1）工作之前（2026-12-30）。** reviewstuff 自己收集 diff，AI 工具裡的「不可讀」
  設定對它無效；不遮蔽密鑰之後，專案需要 `review.exclude` 才能指定哪些路徑不送出。編號不變。
- **Eval 地基（M2）接在本機迴圈（M1）之後。** 沒有 eval 就無法判斷 M3 之後的任何改動是否有效；它也用 M1 的 Codex engine 跑，不必等本地模型。
- 理解（M7）依賴 M3 的意圖、context 與 snippet 比對；它的確定性部分不依賴模型品質，可以和 M3 同時開始。

---

## 7. 如何確認方向是對的

### 7.1 成功條件

| 問題 | 驗證方式 | 通過門檻 |
|---|---|---|
| 品質是否夠好？ | 在自己的 eval 上，與同一模型跑 `/code-review` 或 Codex `/review` 比較 | recall 不明顯落後，guard FP 不高於對方 |
| 是否真的會收斂？ | agent 迴圈 eval：agent 修、reviewstuff 再審，直到 verdict 為 no-issues | 中位數 ≤ 2 輪，沒有任何 case 超過上限仍在新增 finding |
| 本機是否可用？ | 只用本地模型、`local-only` 完成 standard review | 中型 PR 的總耗時可接受（具體數字由 Eval 地基（M2）量出後訂定） |
| 是否有人要用？ | 自己的 repo 與 agent 迴圈 dogfood | 持續使用，且 dismiss 比例逐漸下降 |
| 是否幫助理解？ | dogfood：定期用 `brief --since-ack` 追進度，再抽查實際 diff | 不讀 diff 也能說出產品的主要變化；抽查沒有發現 brief 漏掉的重大結構變化 |

### 7.2 何時該停下來重新評估

- 驗證與分級（M4）完成後，在相同模型下品質仍明顯不如 harness 內建 review，而且差距來自 context 不足、只能靠 agent 讀 repo 才能補上。這時「確定性 context」路線不成立，應改以 `deep` 為預設，或轉為包裝 harness 內建 review 的收斂與 eval 層。
- 託管服務或 harness 內建 review 開始提供本機執行、模型選擇與跨輪狀態。這時差異化只剩 eval 與受管制環境，要重新評估範圍。
- 用 skill 版本（借鏡 tstack `sol-loop` 的預算與記錄，加上 `REVIEW.md`）跑自己的 agent 迴圈與工廠流程時，
  狀態沒有遺失、輸出穩定到能當關卡，也不需要在沒有 agent 的 CI 或只能用本地模型的環境跑。這時 review 節點用
  skill 就夠，reviewstuff 只保留 §4.7「幫開發者維持對產品的理解」或停止開發。

---

## 8. 待決定的問題

1. **`standard` 是否允許 agent 讀 repo？** 建議否，維持 `--dry-run-request` 的精確預覽；只在 `deep` 開放。
2. **`deep` 是否要能在本機執行 repro？** 建議先不做，等 eval 顯示 `cited/traced` 證據等級不夠時再加。
3. **`REVIEW.md` 是否完全相容 Claude Code Review 的格式？** 建議相容（同一份檔案兩邊都能用），但不依賴其
   protected branch 判斷；reviewstuff 一律從舊側讀。
4. **Pre-existing 要不要報？** 建議報但不觸發 gate，並可用規則關閉。
5. ~~舊的定位文件~~：已於 2026-11-29 刪除，內容已併入本文件 §4「reviewstuff 的位置」。
6. **「含狀態機邏輯」怎麼判斷？** 建議由 Find 階段的模型對每組標記，不做純路徑或關鍵字的啟發式，避免雜訊；
   `recommendedTier` 與行為檢查都可用規則關閉。
7. **行為檢查要不要內嵌 model checker？** 建議先不要。先用確定性圖檢查，eval 顯示不足時再評估內嵌 tla-ts 這類
   純 TypeScript、鎖定版本的 library；任何需要使用者另外安裝的方案都不考慮。
8. **終端預設顯示多少 brief？** 建議 JSON 一律附上；終端預設只顯示意圖落差與注意力清單，`--brief` 或
   `reviewstuff brief` 顯示完整內容，避免 review 輸出變得太長。
9. **`ack` 的 checkpoint 與摘要快取要不要進 git？** 建議不要，放在 `.reviewstuff/`，目錄內自帶內容為 `*` 的 `.gitignore`，使用者不用另外設定，可以重建；
   「看懂到哪裡」是個人狀態，不是團隊狀態。
