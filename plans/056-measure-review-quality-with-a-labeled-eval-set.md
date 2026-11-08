# 056 — Measure review quality with a labeled eval set

[← Plan index](./README.md)

**Depends on:** 054。 **Learning:** evaluating a nondeterministic component with labeled fixtures。

**問題：** 目前所有測試只驗證 pipeline 正確（diff、budget、redaction、schema），沒有任何機制回答
「findings 準不準」。之後調 prompt、換模型、改 request budget，都無法知道品質變好或變壞。

**Working state:**

```bash
bun run eval --engine fake                       # deterministic，進預設 test
bun run eval --engine openai-compatible --endpoint http://127.0.0.1:11434/v1/responses \
  --model qwen3-coder --runs 3                    # opt-in live
```

輸出每個 case 的命中情況，以及整體 recall、precision、clean-case false-positive rate 與多次 run 的變異。

**Eval case 格式：** `eval/cases/<id>/` 內含 `case.yaml`、`before/`、`after/`。runner 在 temporary repo
commit `before/`、寫入 `after/` 成為 working-tree 變更，再以不需 build 的 `bun run src/cli.ts review --json`
執行，走與使用者相同的 request 建構、budget 與 redaction 路徑。

```yaml
id: off-by-one-pagination
expected:
  - file: src/paginate.ts
    lines: [12, 14]        # finding 的 line 落在範圍內才算命中
    category: correctness
clean: false               # true 表示任何 finding 都是 false positive
```

**Metrics：** recall = 命中的 expected / 全部 expected；precision = 對到 expected 的 findings / 全部
findings；clean case 另計 false-positive rate。同一 expected 被多個 findings 命中只算一次。severity 與
message 文字不參與判定，避免把評分綁在措辭上。

**In:** case schema 與 decoder、runner script（`scripts/eval.ts`，不是 CLI command）、matching 與 metrics 的
pure functions、human table 與 `--json` summary、`--runs N`、10–15 個起始 cases（off-by-one、null/undefined、
錯誤被吞掉、resource leak、race、injection、權限檢查遺漏，以及至少 3 個應該零 finding 的 clean refactor）。
**Out:** LLM-as-judge、自動產生 cases、CI 內跑 live eval、把 eval 結果寫進 report schema、prompt 調整本身。

**Steps:** 先寫 matching/metrics 的 pure tests；用 fake engine 的 marker 做 deterministic case 驗證 runner
端到端；再加入真實 bug cases；live run 只在明確給 engine 參數時執行，並在開始前印出 case 數與預估 request
數。結果預設輸出到 stdout，不寫入 repo。

**Accept:** fake engine eval 是 deterministic 且在 `bun test` 內；live eval 不在預設 test 執行；每個 case
都走真實 CLI 路徑而非直接呼叫 engine；metrics 對空 findings、全部 clean、重複命中有測試；case 內容不含真實
secrets；README 記錄如何新增 case 與如何解讀數字。
