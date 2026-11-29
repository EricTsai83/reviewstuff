# 054 — Add a local OpenAI-compatible engine

[← Plan index](./README.md)

**Depends on:** 無未完成的前置 plan；現有 engine 以 `src/engines/review-engine-registry.ts` 與
`src/engines/openai-responses-review-engine.ts` 為準。 **Learning:** transport classification from an endpoint,
not from a provider name。

**問題：** `privacy` 預設是 `local-only`，但目前唯一的 `local` engine 是 fake。使用者在預設設定下無法做真正的
review，第一次使用就被迫改成 `cloud-allowed`，與「資料流可控」的定位矛盾。

**Working state:**

```bash
ollama serve   # 或 LM Studio 的 local server
reviewstuff review --engine openai-compatible \
  --endpoint http://127.0.0.1:11434/v1/responses --model qwen3-coder --json
```

在預設 `privacy: local-only` 下可完成真實 review，report 的 privacy decision 記錄 `transport: "local"`。

**Transport 決策：** transport 由 endpoint 判定，而不是由 engine 名稱判定。只有 loopback host
（`localhost`、`127.0.0.0/8`、`::1`）是 `local`；其他任何 host（含 LAN、自架 server、公司內部 gateway）
一律是 `cloud`，因為資料已離開本機。判定是 pure function，在 engine call 前完成，並進 privacy decision。

**設計決策：** 優先重用現有 Responses engine，只把 endpoint 與 API key 變成可設定，不另寫第二套 HTTP、
bounded body、timeout 與 error mapping。實作開始時先以 opt-in smoke 實測 Ollama 與 LM Studio 當下版本的
`/v1/responses` 是否支援 `text.format: json_schema`（strict）：

- 支援：本 plan 只做 endpoint/transport/config。
- 不支援：改為新增一個 Chat Completions（`response_format: json_schema`）adapter，與 Responses engine
  共用 transport、bounded read 與 error 型別；先更新本 plan 再實作。

**In:** registry 新增 `openai-compatible` entry（`acceptsAnyModel: true`、model 必填）；`--endpoint` flag 與
`review.endpoint` config（若 048 已完成，同步更新其 provenance 與 fixtures）；loopback 判定與 transport 映射；API key 改為
optional（`OPENAI_COMPATIBLE_API_KEY`，缺席時不送 `Authorization`）；HTTP 只允許 loopback；`--dry-run-request`
顯示 endpoint 與判定的 transport。
**Out:** 自動偵測或啟動 local server、下載模型、model 清單探測、`openai` engine 的 endpoint override、
provider retry、針對特定模型調 prompt。

**Steps:** 先寫 endpoint → transport 的 decision table 與 pure tests（含 `127.1`、`[::1]`、
`localhost.example.com`、大小寫、port）；registry 接受 endpoint；把 Responses engine 的 provider label 參數化，
error 與 report 顯示 `openai-compatible`；fake transport 的 engine tests；opt-in live smoke（需本機 server，
不進預設 test）。

**Accept:** `local-only` + loopback endpoint 可執行；`local-only` + 非 loopback endpoint 在送出任何 byte 前被
`ReviewCloudPrivacyError` 拒絕且有 e2e；非 loopback 的 `http:` 被拒絕；無 API key 時 header 不含
`Authorization`；`config show` 顯示 endpoint 與來源；既有 `openai` engine 行為與 request body 不變。
