# 046 — Document installation and first review

[← Plan index](./README.md)

**Depends on:** 045。 **Learning:** executable onboarding documentation。

**Working state:** 新使用者可從 README 以 source 或 local build 安裝、設定 local OpenAI-compatible、OpenAI、Anthropic 或 Codex CLI、preview request、完成 first review與
agent-mode example。

**In:** quickstart、provider setup、configuration reference、`config show` effective value/source 說明、
local build/update guidance、troubleshooting、NDJSON recipe、
docs smoke harness。
**Out:** marketing site、unsupported platform instructions、非 v1 commands。

**Steps:** 以實際 `--help`與 schema生成/核對 examples；所有無 credentials commands進 smoke；live/provider/Apple命令標 prerequisite、
成本與副作用；列出 darwin-arm64 support boundary。

**Accept:** docs 不提不存在 flags；Codex CLI 設定段落明說需要 `privacy: cloud-allowed`；session 查詢範例使用
`reviewstuff session findings`/`session prompt`；config reference 說明 precedence、source labels 與 secret-safe
diagnostics，不宣稱支援 global/inherited config；agent example只解析 NDJSON；不提 Homebrew/npm 或簽章版本（發布另行規劃）；fresh-user fixture可照 quickstart完成 fake/no-change smoke。
