# 055 — Add an Anthropic Messages engine

[← Plan index](./README.md)

**Depends on:** 056。現有 engine contract 以 `src/engines/review-engine.ts` 與
`src/engines/review-engine-registry.ts` 為準。 **Learning:** a second provider adapter behind one engine contract。

**問題：** 現有與規劃中的真實 engine（OpenAI、Codex CLI）都來自 OpenAI。寫 code 的 agent 若也是
OpenAI 模型，review 就不是「獨立的第二意見」。

**Working state:**

```bash
ANTHROPIC_API_KEY=... reviewstuff review --engine anthropic \
  --model claude-sonnet-5-5 --privacy cloud-allowed --json
```

得到 schema-constrained findings，report 記錄 `provider: anthropic`、`transport: "cloud"`。

**設計決策：** 不引入 Anthropic SDK，沿用現有 Responses engine 的手寫 HTTP 模式（bounded body、單一 timeout、
allowlisted error identifiers），讓兩個 adapter 的安全邊界一致。若實作時兩者的 transport、bounded read 與
endpoint 驗證有明顯重複，抽出共用的 HTTP transport；不預先抽象。實作前以當下官方文件核對 Messages API 的
structured output 參數名稱、`anthropic-version` header 與 stop reason 列表，不沿用本 plan 撰寫時的假設。

**Error 映射：** 401/403 → `ReviewEngineAuthenticationError`；`stop_reason: refusal` →
`ReviewEngineRefusalError`；`max_tokens` → `ReviewEngineIncompleteError("max_output_tokens")`；無 text block →
`ReviewEngineEmptyOutputError`；JSON 不符 finding schema → `ReviewEngineInvalidOutputError`。response body
只存在 `cause`，不進 render 或 log。

**In:** registry entry（`transport: "cloud"`、`acceptsAnyModel: true`、model 必填）、`ANTHROPIC_API_KEY` 讀取、
request body 映射（`systemInstructions` → `system`，prompt/context → user message）、structured output、
response decode、error 映射、fake transport tests、opt-in live smoke。
**Out:** retry（036）、prompt caching、extended thinking、streaming、tool use、Bedrock/Vertex 端點、
provider metadata 與 usage（037）。

**Steps:** 先以 fixture response 寫 decode 與 error mapping 的 pure tests；再實作 request builder 與 transport；
registry 與 privacy e2e；用 056 的 eval set 跑一次 live，與 OpenAI engine 的結果並列記在完成備註。

**Accept:** `local-only` 下選 anthropic 被拒絕且有 e2e；缺 API key 是 typed authentication error 且不發出
request；每個 error 映射有 fixture；API key 不出現在任何 error、report 或 dry-run 輸出；`--dry-run-request`
不需 API key；既有 engine 行為不變；`bun run typecheck` 與 `bun test` 通過。
