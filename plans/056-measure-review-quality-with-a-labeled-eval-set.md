# 056 — Measure review quality with a labeled eval set

[← Plan index](./README.md)

**Depends on:** 061。 **Milestone:** M2 Eval 地基。 **Learning:** 評測一個不確定的元件。

**問題：** 目前所有測試只驗證 pipeline 正確（diff、budget、redaction、schema），沒有任何機制回答「findings 準不準」。
M3「Review 核心 v2」之後的每個改動（prompt、context、分組、模型）都需要數字證明有改善。依藍圖 §5.8「Eval」，
先做 reviewstuff 開發用的內部 harness，設計成之後可以直接開放成 `reviewstuff eval`。

**Working state:**

```bash
bun run eval --engine fake                                # deterministic，進預設 test
bun run eval --engine codex-cli --privacy cloud-allowed   # opt-in live，用 Codex 訂閱跑
bun run eval add --from-fix 9f3e2a1                       # 把一個修 bug 的 commit 轉成 case
bun run eval --engine codex-cli --baseline eval/baselines/2026-12.json
```

**Case：** `eval/cases/<id>/` 內含 `case.yaml`、`before/`、`after/`。runner 在暫存 repo commit `before/`、寫入 `after/`
成為工作樹變更，再以不需 build 的 `bun run src/cli.ts review --json` 執行，走與使用者相同的路徑。

```yaml
id: off-by-one-pagination
kind: bad            # bad：有已知問題；guard：已知乾淨，必須零 Important
targets:
  - file: src/paginate.ts
    lines: [12, 14]
source: fix-commit   # fix-commit | revert | hand-written
```

- `add --from-fix <sha>`：修 bug 的 commit 的父版本是 `after/`（有 bug），再往前一個版本是 `before/`；修改的位置是
  target。自動取得的位置可能不準，產生後要人工確認。
- guard case：已知乾淨的變更（例如純重構），任何 Important finding 都算誤報。

**評分（藍圖 §5.8）：** finding 落在 target 行範圍 ±2 行即算命中；同一 target 被多個 finding 命中只算一次；
severity 與文字不參與判定。每個 case 取樣 2 次，兩次不一致時補第 3 次。

**指標：** recall、guard 的誤報率、總耗時；summary 記錄 prompt、模型、engine 版本（使用 `codex-cli` 時由 harness 執行 `codex --version` 記錄；report 目前不含 engine 版本）
的 hash，與指定的 baseline 並列比較。

**In:** case schema 與 decoder、runner（`scripts/eval.ts`，不是 CLI 指令）、`add --from-fix`、matching 與 metrics 的
純函式、human table 與 `--json` summary、baseline 比較、10–15 個起始 case（至少 3 個 guard），盡量來自本 repo
真實修過的 bug。
**Out:** 使用者指令 `reviewstuff eval`（dogfood 證明有用才出貨，見情境文件 §5「先用 prototype 驗證的情境」）、
LLM-as-judge、CI 內跑 live eval、收斂輪數的 agent 迴圈 eval（等 M3 之後再加）、brief 的評分（M7）。

**Steps:** 先寫 matching、metrics 與取樣規則的純函式測試；用 fake engine 的 marker 驗證 runner 端到端；加入
`add --from-fix`；收集起始 case；用 Codex engine 跑出第一份 baseline 並存進 `eval/baselines/`。

**Accept:** fake engine eval 是 deterministic 且在 `bun test` 內；live eval 不在預設 test 執行，開始前印出 case 數與
預估 request 數；每個 case 都走真實 CLI 路徑；metrics 對空 findings、全部 guard、重複命中有測試；case 不含真實 secrets；
第一份 baseline 已存檔；README 說明如何新增 case 與解讀數字。
