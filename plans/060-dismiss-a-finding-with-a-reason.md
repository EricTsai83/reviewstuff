# 060 — Dismiss a finding with a reason

[← Plan index](./README.md)

**Depends on:** 059。 **Milestone:** M1 本機迴圈。 **Learning:** 讓作者能推翻 reviewer，但留下紀錄。

**問題：** reviewer 會誤報，或把刻意的設計當成問題。沒有駁回的方式，這種 finding 會一直擋住迴圈，直到撞上輪數上限
（情境文件 §3.2「Agent 邊寫邊檢查」、§3.11「沒人盯的 AI 工廠」）。

**Working state:**

```bash
reviewstuff dismiss f1 --reason "金額在上游已驗證，這裡刻意不重複檢查" --json
reviewstuff review --base main --json   # f1 不再出現在 findings，counts.dismissed 為 1
```

**規則：**

- `<id>` 指目前 branch 最近一輪 report 裡的 finding；狀態存的是它的 fingerprint 與理由。
- `--reason` 必填且不能是空白。寫程式的 agent 也可以 dismiss，否則刻意的設計會永遠擋住流程；代價由理由與
  `counts.dismissed` 承擔，讓人事後看得到。
- 之後的輪次遇到相同 fingerprint：不列在 `findings`，計入 `counts.dismissed`，不影響 `verdict` 與 exit code。
  JSON 另列 `dismissed` 清單（fingerprint、title、理由），human 輸出只顯示數量。
- 新的迴圈（059 的規則）開始時，dismiss 紀錄保留，同一個 branch 不會再看到同一個問題。

**錯誤（一律 exit `2`，訊息說明下一步）：** 目前 branch 沒有任何一輪 review；找不到這個 id；理由空白；
detached HEAD。

**In:** `dismiss` 指令（human 與 `--json` 輸出）、狀態 schema 加入 dismiss 紀錄、review 套用 dismiss、
report 的 `dismissed` 清單（optional key，依 `plans/README.md` 的版本政策不 bump 版本）。
**Out:** 取消 dismiss、跨 branch 共用的 dismiss、把 dismiss 變成規則檔（M3 規則系統）、Pre-existing 的處理（M4）。

**Steps:** 先寫套用 dismiss 的純函式測試；再加指令與狀態寫入；最後 e2e：dismiss 後下一輪不再出現、
`counts.dismissed` 正確、錯誤情況的 exit code。

**Accept:** 上述 e2e 通過；dismiss 的 finding 不影響 verdict 與 exit code；理由出現在 JSON 的 `dismissed` 清單；
錯誤情況都是 exit `2`；`bun run typecheck` 與 `bun test` 通過。
