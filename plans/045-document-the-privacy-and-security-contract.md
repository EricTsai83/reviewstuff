# 045 — Document the privacy and security contract

[← Plan index](./README.md)

**Depends on:** 039。 **Learning:** docs as executable product contract。

**Working state:** 使用者可準確理解 local/cloud data flow、request preview、redaction限制、`.reviewstuff/` 存了什麼與 vulnerability
reporting流程。

**In:** privacy/security docs、data-flow table、threat-model summary、redaction residual risk、SECURITY.md。
**Out:** install quickstart、provider setup walkthrough、marketing site、enterprise policy。

**Steps:** 以現有 privacy/redaction/request pipeline、跨輪狀態（藍圖 §5.5「收斂」）與 brief 摘要快取（藍圖 §4.7「幫開發者維持對產品的理解」）的實際 schema/data 為 source；逐一列出 sent/stored/not-stored data；加入 request preview與
本機狀態的查看範例；定義 security report channel與 supported versions。

**Accept:** 清楚說 secret detection 非保證；明載 OpenAI 與 Anthropic engine 的 transport 是 `cloud`、資料會送到該供應商，
`local-only` 下不可用；明載 058 的 Codex CLI engine 是 cloud transport、內容會送到 OpenAI；只有 fake 與 054 的 loopback OpenAI-compatible engine 是 local transport，非 loopback endpoint 一律是 cloud；privacy內容與 normalized request 及本機狀態一致；沒有非 v1 feature承諾；明載跨輪狀態只存 fingerprint、
finding 狀態、dismiss 理由、scope 端點與輪數，不存 diff 或 source；明載 brief 的 commit 摘要快取含模型產生的程式碼摘要、
可以刪除後重建；兩者的存放位置都需保持被 git ignore；provider 失敗的 attempt metadata 只存在於 terminal output。

