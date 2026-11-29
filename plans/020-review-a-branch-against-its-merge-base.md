# 020 — Review a branch against its merge base

[← Plan index](./README.md)

**Depends on:** 無未完成的前置 plan。現有 scope 以 `src/domain/scope.ts`、`src/git/git-service.ts` 與 `src/commands/review.ts` 為準。
**Milestone:** M1 本機迴圈。 **Learning:** branch comparison 的語意，以及刪掉沒有情境支撐的 scope。

**問題：** AI 工廠的迴圈中途會 commit。現在只能 review 未 commit 的改動，agent commit 之後 reviewstuff 就看不到
這些變更。工廠需要的是「這條 branch 到目前為止的全部改動」。

**Working state:**

```bash
reviewstuff review --base main --json
```

review 從 `git merge-base main HEAD` 到**工作樹**的全部改動，包含 branch 上的 commit、未 commit 的改動與
untracked 檔案。這和 Codex `/review` 對 base branch 的語意（`git diff <merge-base>`）相同。不加 `--base` 時維持
現行為：review 從 `HEAD` 到工作樹的改動。

**Scope contract：**

```ts
type ReviewScope =
  | { readonly kind: "uncommitted" }
  | {
      readonly kind: "branch"
      readonly baseRef: string        // 使用者輸入，只作顯示
      readonly mergeBase: GitObjectId // 已解析，能重現範圍
      readonly head: GitObjectId      // review 當下的 HEAD
    }
```

`ReviewFileSource` 的語意固定為「patch 新側來自哪裡」（`working-tree` 或 `untracked`）；舊側由 scope 決定
（`uncommitted` 是 `HEAD`，`branch` 是 `mergeBase`），同一路徑只產生一份 patch。

**一起刪除的現有程式：** `--staged` 與 `staged` scope。沒有情境用到它，AI 工廠一律用 `--base`；刪掉後
scope 只剩上面兩種，git 層也少一條路徑。

**In:** `--base <ref>`、`rev-parse --verify <ref>^{commit}` 驗證、一次解析 merge-base、從 merge-base 到工作樹的
diff 收集（沿用 `src/git/git-diff.ts` 的單檔 skip：diff 超過上限或無法歸屬時只跳過該檔）、scope 進 report 與 request（改變既有欄位，依 README 的版本政策 bump 並只維護 current fixture）、human/JSON 顯示範圍、刪除 `--staged`。
**Out:** 精確 commit 範圍（`--from`）、自動推斷 base branch、自動 fetch、`--path` 篩選。這些都沒有情境支撐，
需要時再寫 plan。

**Steps:** 先寫 scope schema 與 fixture；再改 `GitService.readDiff` 以 scope 決定舊側；接著 CLI flag 與錯誤；
最後 fixtures：divergent history（base 前進不會納入 upstream-only commit）、找不到 merge-base（typed error，不退回
其他範圍）、detached HEAD、base 等於 HEAD 且工作樹乾淨（沒有變更，不呼叫 engine）、同一檔案在 commit 與
工作樹都有改動只產生一份 patch。

**Accept:** 上述 fixture 各有測試；ref 無效或沒有 merge-base 時在呼叫 engine 前失敗且是 typed error；
report 的 `mergeBase`/`head` 是已解析的 object id；`--staged` 已移除；Git 指令都有輸出上限；
`bun run typecheck` 與 `bun test` 通過。
