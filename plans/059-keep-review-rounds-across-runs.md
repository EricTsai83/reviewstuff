# 059 — Keep review rounds across runs

[← Plan index](./README.md)

**Depends on:** 020。 **Milestone:** M1 本機迴圈。 **Learning:** 以程式而不是模型保存迴圈狀態。

**問題：** agent 迴圈需要知道「這是第幾輪」「哪些問題是新的、哪些已經修好」「什麼時候該停」。這些記錄如果放在
agent 的 context 裡，會被壓縮或在換 agent 時遺失（藍圖 §5.5「收斂」、情境文件 §3.11「沒人盯的 AI 工廠」）。

**Working state:**

```bash
reviewstuff review --base main --json   # 第 1 輪：round 1，finding 都是 new
# agent 修改
reviewstuff review --base main --json   # 第 2 輪：round 2，修好的是 fixed、還在的是 open、新的是 new
reviewstuff review --base main --json   # 沒有新變更：直接回傳上一輪的 report，不呼叫模型，round 不變
```

**狀態放哪裡：** `$(git rev-parse --git-common-dir)/reviewstuff/rounds/<branch>.json`，以 branch 為鍵，所有 worktree
共用，換 agent 或換 worktree 都接得上（情境文件 §6「待決定的問題」第 4 點的建議；實作前先用 dogfood 確認）。
放在 git 目錄內，不會被 commit，使用者也不用設定 `.gitignore`。detached HEAD 沒有 branch，不保存狀態，report 照常
產生（`round: 1`），human 輸出提示原因。

**狀態內容：** 只存收斂需要的最少資料：輪數、scope 端點、這一輪送審內容的 hash、上一輪的 report、每個 finding 的
fingerprint 與狀態。**不另存 diff 或原始碼**（上一輪 report 裡的 `snippet` 例外，它本來就會輸出給呼叫端）。

**規則（由程式決定，不開放呼叫端調整）：**

- 送審內容的 hash 與上一輪相同 → 直接回傳上一輪 report，不呼叫 engine、輪數不變。
- 否則輪數加 1，用 fingerprint 對照上一輪：上一輪有、這一輪也有 → `open`；這一輪才有 → `new`；上一輪有、
  這一輪沒有 → 以 `fixed` 列出，不計入 verdict。
- 上一輪 `verdict` 為 `no-issues` 後又有新變更 → 視為新的迴圈，從第 1 輪開始。
- 輪數上限 3：第 3 輪起仍有未解決的 Important finding 時，`roundLimitReached` 為 `true`。
- `verdict: "incomplete"` 的輪次不計入輪數，避免逾時重試把輪數用完。

**版本政策：** 狀態檔是可以重建的快取。版本不符或內容無法解析時捨棄並從第 1 輪開始，human 輸出提示，
不寫 migration（寫進 `plans/README.md` 的版本政策）。

**In:** 新的 semantic service（跨輪狀態），檔案操作經過 `platform/`；狀態 schema 與 decoder；上述規則的純函式；
run-review 接上狀態；057 的 `round`、`roundLimitReached`、`status` 改由狀態計算；寫入用暫存檔加 rename，避免
同時執行時寫壞。
**Out:** `dismiss`（060）、第二輪起只送新 diff 給模型（M3）、手動重設輪數的指令、清理舊 branch 的狀態。

**Steps:** 先寫規則的 decision table 與純函式測試；再寫狀態 service 與 fake 實作；接上 run-review；最後 e2e：
三輪迴圈、沒有變更時不呼叫 engine（以 fake engine 計數）、兩個 worktree 共用狀態、detached HEAD、狀態檔損壞。

**Accept:** 上述 e2e 都通過；沒有新變更時 engine 呼叫次數為 0；第 3 輪仍有 Important 時 `roundLimitReached` 為 `true`；
狀態檔不含 diff；狀態檔損壞時 review 照常完成並從第 1 輪開始；`bun run typecheck` 與 `bun test` 通過。
