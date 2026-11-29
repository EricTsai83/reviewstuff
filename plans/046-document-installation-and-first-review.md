# 046 — Document installation and first review

[← Plan index](./README.md)

**Depends on:** 045。 **Learning:** executable onboarding documentation。

**Working state:** 新使用者可從 README 以 source 或 local build 安裝、設定 local OpenAI-compatible、OpenAI 或 Anthropic、preview request、完成 first review與
agent-mode example。

**In:** quickstart、provider setup、configuration reference、`config show` effective value/source 說明、
local build/update guidance、troubleshooting、`--json` recipe、
docs smoke harness、從 config schema 產生的 JSON Schema（讓編輯器對 `.reviewstuff.yaml` 提供自動完成與錯誤提示）。
**Out:** marketing site、unsupported platform instructions、非 v1 commands。

**Steps:** 以實際 `--help`與 schema生成/核對 examples；所有無 credentials commands進 smoke；live/provider/Apple命令標 prerequisite、
成本與副作用；列出 darwin-arm64 support boundary。

**Accept:** docs 不提不存在 flags；cloud engine 段落明說需要 `privacy: cloud-allowed`；config reference 說明 precedence、source labels 與 secret-safe
diagnostics，不宣稱支援 global/inherited config；agent example只解析 `--json`；不提 Homebrew/npm 或簽章版本（發布另行規劃）；fresh-user fixture可照 quickstart完成 fake/no-change smoke（fake 需以 `--engine fake` 明確指定，見 032）；JSON Schema 由 config schema 產生，有測試確保兩者不會不同步。
