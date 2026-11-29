# 058 — Add a Codex CLI engine

[← Plan index](./README.md)

**Depends on:** 無未完成的前置 plan。現有 engine contract 以 `src/engines/review-engine.ts` 與 `src/engines/review-engine-registry.ts`
為準；subprocess 一律經過 `src/platform/command-runner.ts`。 **Milestone:** M1 本機迴圈。
**Learning:** 把一個 agent CLI 當成純模型呼叫，而不讓它變成 agent。

**問題：** 本機迴圈要一直跑 review，用 API key 每輪都要付費。Codex 包含在每個 ChatGPT 方案裡，`codex exec`
支援用訂閱登入，CI 則可以用 `CODEX_API_KEY`。用同一個 engine，本機用訂閱、CI 用 API key，review 流程不變。

**Working state:**

```bash
codex login                                   # 一次，用 ChatGPT 訂閱登入
reviewstuff review --engine codex-cli --privacy cloud-allowed --json

CODEX_API_KEY=... reviewstuff review --engine codex-cli --privacy cloud-allowed --json   # CI
```

**設計決策：只當模型，不當 agent。** diff、context 與 prompt 全部由 reviewstuff 組好，從 stdin 送進
`codex exec`；scope、coverage 與 diff 大小上限（`src/git/git-diff.ts`）仍由 reviewstuff 決定。這樣 `--dry-run-request` 仍能精確預覽送出的內容，
coverage 也不必相信模型的自我回報（Codex `/review` 本身不回報漏看哪些檔案）。實作時以當下 `codex exec --help`
核對參數，預期組合是：

- 在每次新建的空暫存目錄執行，讀不到 repo、`AGENTS.md` 或原始碼。
- `--ephemeral --ignore-user-config --ignore-rules --skip-git-repo-check`。
- `-s read-only -c features.shell_tool=false -c project_doc_max_bytes=0`：關掉跑指令的工具與專案文件載入。
- `--output-schema <file>` 鎖住輸出格式，`--output-last-message <file>` 取得最後一則訊息。
- 有指定 model 時加 `-m <model>`；沒指定時用 Codex 的預設，report 記錄 `model: "default"`。

**Error 映射：** 找不到 `codex` 執行檔 → 設定錯誤並說明安裝方式；未登入或 key 無效 →
`ReviewEngineAuthenticationError`；逾時 → 沿用現有 timeout error；非零結束或輸出不符 schema →
`ReviewEngineInvalidOutputError`；stderr 只放在 `cause`，不進 render 或 log。

**In:** registry entry `codex-cli`（`provider: openai`、`transport: "cloud"`、`acceptsAnyModel: true`、model optional）；
`CommandRequest` 新增有上限的 optional stdin；暫存目錄的建立與清除；
參數組合；輸出 decode 成 `ReviewCandidateFinding`（`src/domain/finding.ts`）；report 記錄 Codex CLI 版本（`codex --version`），讓 eval 能比較；
fake runner 測試；opt-in live smoke。
**Out:** 讓 Codex 讀 repo 的 agent 模式（屬於 M9 Deep）、Claude 訂閱的同類 engine（Anthropic 2026 年 2 月起
禁止在第三方工具使用訂閱 OAuth，條款確認前不做；Claude 走 055 的 API）、自動安裝或登入 Codex、retry。

**Steps:** 先以 fake `CommandRunner` 寫參數組合、stdin 上限、暫存目錄清除與 error 映射的測試；再接 registry 與 privacy；
最後 opt-in live smoke（需本機已 `codex login`，不進預設 test）。

**Accept:** `local-only` 下選 `codex-cli` 在啟動 subprocess 前被拒絕且有 e2e；subprocess 的 cwd 是空暫存目錄、
結束後刪除，且有測試；參數一定包含關閉 shell 工具與專案文件載入的設定；送進 stdin 的內容與 `--dry-run-request`
顯示的 prompt 相同；`CODEX_API_KEY` 不出現在任何 error、report 或 dry-run 輸出；既有 engine 行為不變；
`bun run typecheck` 與 `bun test` 通過。
