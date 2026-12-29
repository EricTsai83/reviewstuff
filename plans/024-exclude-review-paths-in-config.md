# 024 — Exclude review paths in config

[← Plan index](./README.md)

**Depends on:** 025。 **Milestone:** M6 排除規則。 **Learning:** documented ignore semantics；判斷獨立於作者。

> 排序說明：本 plan 在 025（集中管理檔案跳過規則）之後執行，exclusion 直接掛在 025 的 central selection policy
> 與 coverage reason 基礎設施上，不另建第二套 exclusion 路徑。

> 設計決定：排除規則寫在既有的 `.reviewstuff.yaml`，不另開 `.reviewstuffignore`。設定只放一個地方，沿用現有的
> 嚴格 schema 驗證（不認得的欄位直接報錯）的錯誤訊息。

> 為什麼排在前面：reviewstuff 不遮蔽密鑰，review 範圍內的內容照原樣送出（藍圖 §5.7「Privacy」）。
> `review.exclude` 是專案指定「這些路徑不送出」的唯一方式，例如已被 Git 追蹤的 `.env`。

**Working state:** `.reviewstuff.yaml` 的 `review.exclude` 用 gitignore 風格的 glob 再排除 selected paths，
被排除的檔案在 coverage 顯示 stable reason，屬於政策性排除，不讓 review 變成不完整（`src/review/review-exit.ts` 的 `isResourceSkip`、025）。

```yaml
review:
  exclude:
    - dist/
    - "**/*.generated.ts"
```

**判斷獨立於作者：** 在 AI 工廠裡，寫 code 的 agent 就是被 review 的對象，它可能在同一個 diff 裡把自己改的檔案
加進 `exclude`。如果這次 review 的變更改到了 `.reviewstuff.yaml` 的 `review.exclude`，排除範圍改用變更前的版本
（working-tree / staged scope 用 `HEAD`，committed range 用 base），並在 human 與 JSON 輸出明確提示
「排除規則在這次變更中被修改，新規則下一次 review 才生效」。設定檔本身的改動照常 review。

**In:** 文件化的 glob 語意（以 gitignore 子集為準，明列支援與不支援的語法）、ordered exclusion rules、
invalid pattern 的 typed error、變更前版本的讀取與提示、exclude 規則 hash metadata。
**Out:** 用 `!` 重新納入內建的 hard exclusion、global exclude 設定、獨立的 `.reviewstuffignore` 檔、密鑰偵測或遮蔽、內建的秘密路徑清單。

**Steps:** 選定並記錄 pattern grammar；pure matcher fixtures；config schema 加 `review.exclude`；從 git 讀取變更前的
`.reviewstuff.yaml`；以 025 的 central selection policy 掛載 exclusion reason（沿用其 coverage reason 語意，不新增平行機制）。

**Accept:** exclude 只縮小 selection；被排除檔案的內容不出現在 request 與 `--dry-run-request`；invalid pattern 有明確 typed error；diff 新增的 exclude 規則對該次 review 不生效且有
e2e 佐證；相同規則產生相同 hash；human/JSON 的排除計數一致。
