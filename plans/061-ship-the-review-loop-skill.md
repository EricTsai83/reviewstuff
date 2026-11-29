# 061 — Ship the review loop skill

[← Plan index](./README.md)

**Depends on:** 060。Codex CLI engine 以 `src/engines/codex-cli-review-engine.ts` 為準。 **Milestone:** M1 本機迴圈。 **Learning:** 把迴圈的判斷交給 skill，把確定性交給 CLI。

**問題：** reviewstuff 提供了關卡訊號（exit code、`verdict`、`roundLimitReached`）與跨輪狀態，但 coding agent
還不知道什麼時候呼叫、怎麼依結果分支、什麼時候該停。藍圖 §4.1「在 AI 工廠中的位置」的分工是：需要判斷的節點用
skill，需要確定性的節點用 CLI。這個 plan 補上 skill 這一半，讓本機可以一直跑「寫 → review → 修」的迴圈。

**Working state:** 在 reviewstuff 自己的 repo 裡，對 Claude Code 或 Codex 說「實作 X，交差前用 reviewstuff 審過」，
agent 會依 skill：

1. 寫完後執行 `reviewstuff review --base <預設分支> --json --fail-on important`。
2. exit `0`：回報完成，附上 `verdict` 與輪數。
3. exit `1`：修掉達到門檻的 finding；認為是刻意的設計就 `reviewstuff dismiss <id> --reason "..."`；再跑一次。
4. exit `2`：不得宣稱通過；重試一次，仍然是 `2` 就停下來，告訴使用者原因。
5. `roundLimitReached: true`：停下來，把未解決的 finding 與自己的判斷交給使用者，不再繼續修。

**交付物：**

- `skills/reviewstuff-review-loop/SKILL.md`：一份同時適用 Claude Code 與 Codex 的 skill（兩者都讀 `SKILL.md`
  格式；實作時以當下文件核對 frontmatter 與安裝路徑）。內容只呼叫 reviewstuff 本身，不提其他 skill 或工具
  （藍圖 §4.5「非目標」）。
- 一段可以貼進 `AGENTS.md` 的簡短使用說明，給沒有 skill 機制的 harness。
- README 的安裝步驟：把 skill 複製或 symlink 到 `.claude/skills/` 或 `.agents/skills/`。自動安裝留給 `init`（M8）。
- reviewstuff 自己的 repo 安裝這份 skill，作為 dogfood。

**In:** skill 內容、`AGENTS.md` 段落、安裝說明、dogfood 設定、一個檢查 skill 裡提到的指令與 flag 都存在的測試
（從 `--help` 核對，避免 skill 與 CLI 不同步）。
**Out:** `init` 指令、`quick` 檔位的使用規則（M4）、CI 範例（M8）、編排器（T3 Code、GitHub Actions）的整合範例。

**Steps:** 先寫 skill 與 `AGENTS.md` 段落；加 flag 同步測試；在本 repo 用 Codex 訂閱跑一次真實迴圈（至少一輪
`issues-found` 之後修到 `no-issues`），把觀察到的問題回頭修進 skill。

**Accept:** skill 裡的每個指令與 flag 都通過同步測試；dogfood 迴圈有紀錄（commit message 或 PR 描述記錄輪數與結果）；
迴圈遇到 exit `2` 或 `roundLimitReached` 時會停下來；`bun run typecheck` 與 `bun test` 通過。
