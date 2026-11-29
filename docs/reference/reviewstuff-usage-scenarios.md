# reviewstuff 使用情境設計

- **日期：** 2026-11-12（2026-11-18 修訂：`eval` 先作為內部工具，dogfood 證明有用再出貨；2026-11-29 修訂：新增 AI 工廠這個角色與 §3.11「沒人盯的 AI 工廠」，§3.10 的 exit code 契約提前到第一版；2026-11-30 修訂：§3.3、§3.11 改用 `--base` review 整條 branch，§3.11 補上在本機用 Codex 訂閱跑同一個迴圈，§6 第 3、4 點定案）
- **狀態：** 草案。這份文件是產品設計的上游：指令、檔位、輸出格式都從這裡的情境推導。和
  [《產品設計藍圖》](reviewstuff-product-design.md)衝突時以本文件為準，再回頭修改藍圖。
- **讀者：** 決定產品方向的人

---

## 這份文件怎麼用

1. **情境就是規格。** 每個情境都寫出使用者實際打的指令和看到的第一屏。功能的行為和 schema 要配合情境，不是反過來
   （借鏡 pstack `architect`：先寫使用方式，型別從使用方式推導）。
2. **沒有情境支撐的功能不做。** 每個功能都要能指出它服務哪個情境；指不出來的，延後或刪掉
   （借鏡 pstack `experience-first`：每個功能都要服務核心流程）。
3. **核心情境先用 prototype 驗證。** 寫 engine 之前，先在真實的 repo 上手動做出輸出，確認真的有幫助（§5「先用 prototype 驗證的情境」）。

文中的終端畫面都是設計用的示意，數字與檔名是虛構的。

---

## 1. 誰在用

| 角色 | 描述 | 第一版 |
|---|---|---|
| **開發者** | 一個人或小團隊。大部分 code 由 coding agent（Claude Code、Codex、Cursor 等）寫，自己負責產品方向與最後把關。不想逐行讀每個改動，但不想失去對產品的掌控。 | ✅ 主要對象 |
| **開發者的 coding agent** | 在迴圈裡寫 code 的 agent。需要穩定的 JSON、知道什麼時候可以宣告完成、不會被同一個問題來回卡住。 | ✅ |
| **AI 工廠** | 把寫 → 驗證 → review → 開 PR → merge 串成沒人盯的流程：skill（例如 tstack `full-send`）、編排器（T3 Code、GitHub Actions、`claude -p`、`codex exec`）。review 是其中一個節點。需要穩定的 exit code 與 JSON、不被寫程式的 agent 左右的結論、換 agent 接手也不會遺失的跨輪狀態。 | ✅ 主要對象 |
| **團隊與 CI** | 在 PR 上跑 review 的隊友與 pipeline。 | 部分：exit code 契約隨 AI 工廠進第一版；CI 範例與 artifact 之後 |

---

## 2. 整體想像：一個開發者的一週

**週一早上**，你請 agent 做「訂閱方案升級」。agent 每完成一段就自己跑一次快速檢查，修掉明顯的問題；它覺得做完時跑一次
標準檢查，通過了才回報你。（→ Agent 邊寫邊檢查、Agent 交差前的關卡）

**週一下午**，你回到電腦前。diff 有 1,200 行，你不讀，先看變更簡報。五分鐘內你知道它做了什麼、順手把 CI 的 timeout
改長了（你沒要求）、該先看哪兩個檔案。你請 agent 撤掉 CI 的改動，讀完那兩個檔案，開 PR。（→ 接手 AI 的成果）

**週二晚上**，你下班前把「訂閱方案降級」交給一條自動流程，整晚沒人看。流程在 agent 宣稱做完時呼叫 reviewstuff，
依 exit code 決定往下走還是退回修；第三輪仍有一個 finding 雙方各有道理，流程停在開 PR 之前，把兩邊的理由留給你。
週三早上你花兩分鐘做決定，流程接著把 PR 開完。（→ 沒人盯的 AI 工廠）

**週三**，簡報提醒這次改到付款流程，建議跑深度檢查。深度檢查畫出前後的流程圖：「付款失敗」多了一條直接進入
「已啟用」的路。這不是你要的。（→ 改到關鍵流程）

**週五**，上週的優惠碼 bug 修好了。你把那個修 bug 的 commit 加進 eval，確認 reviewstuff 以後抓得到同一類問題。
（→ 被 bug 咬過之後）

**隔週一**，你休假回來，agent 這幾天合了 38 個 commit。你跑一次追進度，十分鐘知道產品多了什麼、哪些流程變了、
有哪兩件事需要你決定，然後標記「看懂了」。（→ 離開幾天後追上進度）

這一週裡，reviewstuff 做了兩件事：**讓 agent 和 AI 工廠自己把品質收斂好**，以及**讓你不讀完每一行也掌握產品**。

---

## 3. 情境

### 3.1 第一次在專案裡使用

**情境。** 你剛裝好 reviewstuff，想在自己的專案試試。

**你做什麼。**

```
$ reviewstuff init
```

**你看到什麼。**

```
reviewstuff 初始設定

模型      要用哪個模型 review？
          › 本機模型（OpenAI 相容端點，例如 http://localhost:11434/v1）— 資料不離開本機
            雲端模型（OpenAI、Anthropic）— 需要 API key，會設定 privacy: cloud-allowed
規則      找到 AGENTS.md；沒有 REVIEW.md（可選，之後再加）
agent     要把 reviewstuff 的使用說明加進 AGENTS.md 嗎？加了之後 agent 會自己在迴圈中呼叫 [y/N]

已寫入 .reviewstuff.yaml
下一步：reviewstuff review
```

**接下來。** 跑第一次 review。如果同意加入使用說明，agent 之後會自己在對的時機呼叫 reviewstuff。

**成功的感覺。** 五分鐘內跑完第一次 review，不用讀文件。

**用到的功能。** `init`、設定檔、預設 `local-only`、隨 reviewstuff 發佈的 agent 使用說明。

**不做。** 不要求安裝任何其他工具，不需要註冊帳號。寫入 AGENTS.md 一定先問。

---

### 3.2 Agent 邊寫邊檢查

**情境。** agent 正在實作功能，剛完成一個段落，例如加完一個 API 和它的測試。它要在繼續之前知道有沒有明顯的問題。

**agent 做什麼。**

```
$ reviewstuff review --quick --json
```

**agent 看到什麼。**

```json
{
  "verdict": "issues-found",
  "tier": "quick",
  "final": false,
  "round": 2,
  "counts": { "important": 1, "nit": 0, "preExisting": 0 },
  "findings": [
    {
      "id": "f1",
      "status": "new",
      "severity": "important",
      "title": "Reject expired coupons before applying the discount",
      "file": "src/billing/coupon.ts",
      "startLine": 42,
      "endLine": 47,
      "body": "applyCoupon 沒檢查 expiresAt；過期的優惠碼仍會折抵。"
    }
  ]
}
```

**接下來。** 修掉 Important；nit 自己判斷；認為是刻意的就 `reviewstuff dismiss f1 --reason "..."`，之後不會再出現。
然後繼續寫。

**成功的感覺。** 不打斷 agent 的節奏；只看到這一輪新改的東西；同一個問題不會一直回來。

**用到的功能。** `quick` 檔位、只看新 diff、跨輪身分（fingerprint）、`dismiss`、JSON。

**刻意的取捨。** `quick` 不做獨立驗證，所以可能有誤報。這是速度的代價，也是為什麼 `final` 一定是 `false`：
`quick` 的結果不能當作「做完了」的依據。

---

### 3.3 Agent 交差前的關卡

**情境。** agent 認為功能做完了，準備回報你。它必須先通過一次完整的 review。

**agent 做什麼。**

```
$ reviewstuff review --base main --json
```

**agent 看到什麼（三種結果）。**

| 結果 | agent 該做什麼 |
|---|---|
| `verdict: "no-issues"`、`final: true` | 回報你「做完了」，附上 review 結論 |
| `verdict: "issues-found"` | 修掉，再跑一次 |
| `verdict: "incomplete"` | 不得宣稱通過；告訴你原因，例如模型 timeout、有檔案沒審到 |
| `roundLimitReached: true`（第 3 輪仍有未解決的 finding） | **停下來**告訴你「這個做法可能有問題」，不要繼續修 |

**成功的感覺。** 你收到「做完了」的時候，這份成果已經過一次獨立的 review；agent 不會陷入無限修改。

**用到的功能。** `standard` 檔位、獨立驗證（可用不同模型家族）、verdict、輪數上限、agent 使用說明中的處理規則。

---

### 3.4 接手 AI 的成果

**情境。** agent 說做完了。開 PR 之前，你要看懂它做了什麼。diff 有 1,200 行，你不想逐行讀。

**你做什麼。**

```
$ reviewstuff brief            # 終端
$ reviewstuff brief --html     # 在瀏覽器看，含流程圖
```

**你看到什麼。**

```
新增訂閱方案升級 — 3 個 commit，23 個檔案，+1,184 −212

意圖
  讓使用者在方案頁升級，按比例計費，升級後立即生效。

跟意圖無關的改動（請確認）
  · .github/workflows/ci.yml:18   測試 timeout 從 10 分鐘改成 30 分鐘
  · package.json:41               新增依賴 date-fns

先看這裡
  1. src/billing/proration.ts:30-88    新的按比例計費，處理金額
  2. src/billing/plan-change.ts:12     公開函式 changePlan 的參數改了，有 4 個呼叫端
  3. db/migrations/0042_plan_history.sql   新資料表

沒有測試碰到的改動
  · src/billing/proration.ts:71   roundToCents()

可以略讀（14 個檔案）：改名 3、搬移 2、純格式 9

想問你的問題
  · plan-change.ts:57   升級失敗時不再退回原方案，是刻意的嗎？

Review 結論：沒有 Important 問題（standard，第 2 輪）
```

**接下來。** 照「先看這裡」讀兩三個檔案；無關的改動請 agent 撤掉或說明理由；回答問題；開 PR。

**成功的感覺。** 幾分鐘內就能用自己的話說出這次改了什麼，而且確定沒有漏看重要的地方。

**用到的功能。** 變更簡報的所有區塊、每一項都附出處、可略讀的判斷。

**不做。** 不判斷「可以 merge」；簡報不影響 review 的結論與 exit code。

---

### 3.5 離開幾天後追上進度

**情境。** 你休假或忙別的事幾天，agent 合了幾十個 commit。你要知道產品現在變成怎樣，而不是逐個看 commit。

**你做什麼。**

```
$ reviewstuff brief --since-ack
  …看完之後…
$ reviewstuff ack
```

**你看到什麼。**

```
自從你上次看懂（11/05）之後：38 個 commit

有 2 件事要你決定
  · 新增對外呼叫 api.stripe.com/v1/refunds（src/billing/refund.ts:22）— 是預期中的嗎？
  · 刪除了 tests/auth/session-expiry.test.ts — 是刻意的嗎？

產品多了什麼
  · 方案升級與按比例計費
  · 退款流程

流程的變化
  · 付款：多了「部分退款」狀態

結構變化
  · 新資料表 2 個、新環境變數 STRIPE_WEBHOOK_SECRET、新依賴 2 個

最常被改的地方
  · src/billing/（21 個 commit）

看完後執行 reviewstuff ack，下次從這裡開始。
```

**接下來。** 先處理「要你決定」的事，必要時再用 `reviewstuff brief --since <commit>` 細看某一段，最後 `ack`。

**成功的感覺。** 十分鐘內追上進度；不讀 diff 也能說出產品主要的變化。

**用到的功能。** 每個 commit 的摘要快取、`ack` 進度記錄、結構變化偵測。寫法借鏡 pstack `ketchup`：
先講要你決定的事，用白話，不放你用不到的 hash 和路徑。

**不做。** 不寫入 repo；「看懂到哪裡」是你個人的狀態，不是團隊共用的。

---

### 3.6 改到關鍵流程

**情境。** 這次改動碰到付款、登入、同步這類流程。逐行看每一處都沒錯，但整個流程可能多了一條不該有的路。

**怎麼觸發。** 兩種：

- 你在規則裡把這些路徑設成一律深度檢查，reviewstuff 自動升級。
- 一般 review 發現改到流程類邏輯，在結論裡建議：

```
建議用深度檢查重跑：src/billing/ 新增了付款失敗後的狀態轉換
  reviewstuff review --deep
```

**你看到什麼。** 前後兩張流程圖（`--html` 中並排顯示），加上結構檢查的結果：

```
付款流程的變化
  + 付款失敗 → 已啟用      plan-change.ts:57   ⚠ 新的轉換
  − 付款失敗 → 原方案      （已移除）

Important  「付款失敗」可以直接進入「已啟用」，使用者沒付款也能升級（plan-change.ts:57）
```

**接下來。** 對照意圖，判斷這條新路是不是你要的。

**成功的感覺。** 不用讀完所有程式碼，看一張圖就確認行為對不對。

**用到的功能。** `deep` 檔位、路徑規則、深度檢查的建議、流程差異圖與結構檢查。這是實驗功能，eval 證明有效才出貨。

---

### 3.7 被 bug 咬過之後

**情境。** 線上出了 bug，你修好了。你希望 reviewstuff 以後能抓到同一類問題，而且要能證明。

**你做什麼。**

```
$ reviewstuff eval add --from-fix 9f3e2a1
$ reviewstuff eval
```

**你看到什麼。**

```
已加入 case：coupon-expiry（修正前的版本是問題，修改的位置是答案）

目前設定在這個 case 上：沒抓到（0/2 次）
提示：在 REVIEW.md 加一條規則，或改用其他模型，再跑一次 reviewstuff eval
```

同一類問題在不同的 review 裡出現兩次以上時，review 結論也會建議你把它變成 lint、型別或規則。

**成功的感覺。** 每個 bug 都讓 reviewer 變得更好，而且看得到證據。

**用到的功能。** `eval add --from-fix`、`eval`、重複類別的提醒。

---

### 3.8 換模型或改規則之前

**情境。** 你想從雲端模型改成本地模型，或者剛改了 REVIEW.md。你想知道品質有沒有變差。

**你做什麼。**

```
$ reviewstuff eval --model local/qwen3-coder
```

**你看到什麼。**

```
                  目前設定（基準）    local/qwen3-coder
抓到的 bug         11/14               9/14
乾淨變更的誤報      1                   3
平均耗時           42 秒               95 秒
```

**成功的感覺。** 用自己專案的數字做決定，而不是靠感覺。

**用到的功能。** `eval`、與基準比較。

---

### 3.9 程式碼不能離開公司

**情境。** 公司規定原始碼不能送到外部服務，或只允許特定的雲端服務。

**你做什麼。** 什麼都不用做，預設就是 `local-only`。想確認送出什麼時：

```
$ reviewstuff review --dry-run-request
```

**成功的感覺。** 資安同事問「送出了什麼」時，你答得出來，而且有紀錄。

**用到的功能。** `local-only` 預設、redaction、送出前預覽、深度檢查的讀檔紀錄。

---

### 3.10 團隊 PR 的 CI review（之後）

**情境。** 隊友開 PR，CI 跑 reviewstuff。review 結論決定 CI 的結果，變更簡報存成 artifact，要不要貼到 PR 由團隊的 CI 決定。

**為什麼延後。** 第一版先把開發者自己與 AI 工廠的情境做好。exit code 契約已經隨 §3.11「沒人盯的 AI 工廠」進入第一版；
這個情境只多了 CI 範例與 artifact 的做法。

---

### 3.11 沒人盯的 AI 工廠

**情境。** 你把一個任務交給自動流程，例如 tstack `full-send` 這類 skill，或用 T3 Code、GitHub Actions 串起來的 workflow：
agent 寫 code、證明有效、review、開 PR、等 CI。整個過程沒有人看。review 是其中一個節點，流程靠它的結論決定往下走還是退回。
寫程式的 agent 不能控制這個結論，流程中途換一個 agent 接手，也要接得上前面的輪次。

**流程做什麼。**

```
$ reviewstuff review --base main --json --fail-on important
```

`--base main` review 從 merge-base 到工作樹的全部改動：迴圈中途 agent 會 commit，只看未 commit 的改動會漏掉前面的輪次。

流程只看 exit code 決定分支，JSON 給修正的 agent 用：

| exit code | 意思 | 流程該做什麼 |
|---|---|---|
| `0` | 結論可信，沒有達到門檻的 finding | 往下走：開 PR |
| `1` | 結論可信，有達到門檻的 finding | 交給 agent 修；認為是刻意的就 `reviewstuff dismiss <id> --reason "..."`；再呼叫一次 |
| `2` | 沒有可信的結論：`incomplete`（timeout、有檔案沒審到）、設定錯誤、執行失敗 | **不得當作通過**；重試一次，仍然是 `2` 就停下來問人 |

**流程看到什麼（第三輪仍沒有共識）。**

```json
{
  "verdict": "issues-found",
  "tier": "standard",
  "final": true,
  "round": 3,
  "roundLimitReached": true,
  "counts": { "important": 1, "nit": 0, "preExisting": 0, "dismissed": 2 },
  "findings": [
    {
      "id": "f4",
      "status": "open",
      "severity": "important",
      "title": "Keep the old plan when the downgrade charge fails",
      "file": "src/billing/plan-change.ts",
      "startLine": 88,
      "endLine": 95,
      "body": "降級扣款失敗時直接套用新方案，使用者會失去已付費的功能。"
    }
  ]
}
```

`roundLimitReached` 為 `true` 時，流程**停下來**：不再修、不開 PR、不 merge，把仍未解決的 finding 和 agent 的反駁理由留給人。

**接下來。** 早上你看到兩種結果之一：一個附上 review 結論與輪數的 PR；或一個停在關卡前、清楚寫出卡在哪裡、需要你決定什麼的任務。

**在本機跑同一個迴圈。** 開發時不必等 CI：coding agent 依隨 reviewstuff 發佈的迴圈 skill，在本機一直跑「寫 → review → 修」。
engine 用 Codex CLI 搭配 ChatGPT 訂閱，不必每輪付 API 費用；同一條流程放到 CI 時，只把登入方式換成 API key，結論與 exit code 的語意不變。

**成功的感覺。** 不會看到「review timeout 被當成通過」，也不會看到「agent 跟 reviewer 來回改了 20 輪」。流程中途崩潰重跑時，
沒有新變更就直接拿到上一輪的結果，不重新呼叫模型，也不會重算輪數。

**用到的功能。** `--json`、exit code 契約、`--fail-on`、`incomplete`、跨輪狀態、輪數上限與 `roundLimitReached`、`dismiss --reason`、
`counts.dismissed`、沒有新變更時沿用上一輪結果。

**刻意的取捨。** 寫程式的 agent 可以 `dismiss`，否則刻意的設計會永遠擋住流程。代價是 agent 可能用 dismiss 混過關卡，所以每個 dismiss
都要寫理由，數量留在 `counts.dismissed`，內容留在跨輪狀態裡，讓人事後看得到。

**不做。** 不提供調整輪數上限或停止條件的 CLI 參數，迴圈控制在 reviewstuff 的程式裡；上限只能由人寫在 `.reviewstuff.yaml`，
而且讀的是這次變更之前的版本，agent 改設定檔也不會在同一輪生效；不編排流程、不開 PR、不 merge、不在 PR 上留言，
這些交給 skill 與編排器。

---

## 4. 從情境推導出的設計

### 4.1 指令

第一版只有這些指令，每個都有它服務的情境：

| 指令 | 服務的情境 |
|---|---|
| `reviewstuff init` | 第一次在專案裡使用 |
| `reviewstuff review --quick` | Agent 邊寫邊檢查 |
| `reviewstuff review` | 接手 AI 的成果、開發者手動 review 未 commit 的改動 |
| `reviewstuff review --base main --json --fail-on important` | Agent 交差前的關卡、沒人盯的 AI 工廠、團隊 PR 的 CI review |
| `reviewstuff review --deep` | 改到關鍵流程 |
| `reviewstuff dismiss` | Agent 邊寫邊檢查、沒人盯的 AI 工廠 |
| `reviewstuff brief`（`--html`、`--since`、`--since-ack`） | 接手 AI 的成果、離開幾天後追上進度 |
| `reviewstuff ack` | 離開幾天後追上進度 |
| `reviewstuff eval`、`eval add --from-fix`（dogfood 證明有用才出貨，見 §5「先用 prototype 驗證的情境」） | 被 bug 咬過之後、換模型或改規則之前 |
| `reviewstuff review --dry-run-request` | 程式碼不能離開公司 |
| `reviewstuff doctor`（尚未實作，目前沒有對應的 plan） | 第一次使用時排除設定問題 |

### 4.2 三個檔位

| 檔位 | 誰選 | 什麼時候 | 結果能不能當作「做完了」 |
|---|---|---|---|
| `quick` | agent，依 agent 使用說明 | 邊寫邊檢查 | **不能**（`final: false`） |
| `standard` | agent 交差前；開發者手動；CI | 交差前、接手時、PR | 能 |
| `deep` | 路徑規則自動升級；開發者看到建議後決定；release 前手動 | 改到關鍵流程 | 能 |

原本藍圖寫的「pre-commit」「pre-push」沒有對應的情境，所以拿掉：在 agent 寫 code 的流程裡，真正的關卡是
「agent 交差前」，不是開發者每次 commit。想自己掛 git hook 的人可以呼叫 `standard`，但產品不為它另外設計。

### 4.3 情境帶出、藍圖原本沒有的東西

| 新東西 | 來自哪個情境 |
|---|---|
| `init` 指令，以及隨 reviewstuff 發佈的 agent 使用說明（寫入 AGENTS.md 前先問） | 第一次在專案裡使用 |
| report 的 `final` 欄位：`quick` 一律 `false` | Agent 邊寫邊檢查、Agent 交差前的關卡 |
| 超過輪數上限時，agent 應該停下來回報，而不是繼續修（寫在 agent 使用說明裡） | Agent 交差前的關卡 |
| 簡報的寫法規則：先講要你決定的事、用白話、不放用不到的 hash 和路徑 | 離開幾天後追上進度 |
| `eval --model` 與基準並排比較 | 換模型或改規則之前 |
| exit code 契約進第一版：`0` 通過、`1` 有達到門檻的 finding、`2` 沒有可信的結論（含 `incomplete`） | 沒人盯的 AI 工廠 |
| report 的 `roundLimitReached` 欄位，讓流程不必自己數輪數 | 沒人盯的 AI 工廠 |
| `counts.dismissed`：dismiss 的數量留在 report 裡 | 沒人盯的 AI 工廠 |

### 4.4 沒有情境支撐，延後或刪掉

| 項目 | 處置 | 理由 |
|---|---|---|
| pre-commit、pre-push 的用法 | 刪掉 | 見 §4.2「三個檔位」 |
| MCP server | 延後 | agent 用 CLI 加 JSON 已經足夠 |
| 整個 repo 的產品地圖 | 延後 | 等「追上進度」證明有用再做 |
| 內嵌 model checker | 延後 | 等流程差異圖的 eval 結果 |
| 成本報表 | 不做 | 沒有情境 |
| 調整輪數上限或停止條件的 CLI 參數 | 不做 | 迴圈控制屬於 reviewstuff，不屬於呼叫端；上限只能寫在設定檔並從舊側讀（§3.11「沒人盯的 AI 工廠」） |

---

## 5. 先用 prototype 驗證的情境

「接手 AI 的成果」與「離開幾天後追上進度」是這個產品和其他 reviewer 最不一樣的地方，也最不確定有沒有用。

做法：在寫 engine 之前，先在 reviewstuff 自己的 repo 上，用現有的 coding agent 照 §3.4「接手 AI 的成果」、§3.5「離開幾天後追上進度」的畫面格式手動產生
簡報，實際用一到兩週。每次記錄：

- 哪些區塊真的看了、哪些沒看
- 簡報讓你發現了什麼（例如抓到 agent 多做的事）
- 有沒有簡報漏掉、事後才發現的重要改動

結果決定簡報要留哪些區塊、怎麼排序，然後才實作。

「被 bug 咬過之後」與「換模型或改規則之前」也一樣不確定。eval harness 先作為 reviewstuff 開發用的內部工具（藍圖 §5.8「Eval」）；
dogfood 時記錄自己是否真的會在修完 bug 後用 `eval add --from-fix` 建 case、自動取得的目標位置準不準、case 數量是否足以分出模型之間的差異。
確認會用、數字可信，才出貨使用者指令 `reviewstuff eval`。

---

## 6. 待決定的問題

1. **`init` 要不要自動偵測本機模型？** 例如偵測到本機的 OpenAI 相容端點就預設使用。方便，但偵測錯誤會讓第一次使用的人困惑。
2. **「看懂到哪裡」要不要依 branch 分開記？** 建議第一版只記一個，跟著目前 branch 的 HEAD。
3. ~~agent 使用說明要不要也提供 Claude Code、Codex 的 skill 格式？~~ 已定案（2026-11-30）：隨 reviewstuff 發佈一份同時適用
   Claude Code 與 Codex 的迴圈 skill，另附一段給其他 harness 的 `AGENTS.md` 說明（plan 061「Ship the review loop skill」）。
4. **AI 工廠每個 agent 用不同 worktree 時，跨輪狀態放哪裡？** `.reviewstuff/` 在 checkout 裡，換 worktree 就看不到上一輪。
   建議第一版以 branch 為鍵存在 git common dir（所有 worktree 共用），換 agent 或換 worktree 都接得上；實作前先用 dogfood 確認。
   已採用為 plan 059「Keep review rounds across runs」的設計。
