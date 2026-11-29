# reviewstuff (work in progress)

A local code review CLI that reviews Git changes with an AI engine and reports
findings as human-readable text or JSON. It is designed to be the review node
in AI coding pipelines; see the
[product design](./docs/reference/reviewstuff-product-design.md).

## Repository configuration

Each selected Git working-tree repository may contain one optional
`.reviewstuff.yaml` at its root:

```yaml
review:
  workload: standard
  privacy: local-only
  engine: fake
  provider: fake
  model: fake-reviewer-v1
  timeoutMs: 120000
  concurrency: 2
```

The `fake` engine only reports `REVIEWSTUFF_FAKE_FINDING` markers and exists
for tests. For a real review, use `engine: openai` with a `model`, set
`OPENAI_API_KEY`, and allow cloud transport (see `privacy` below).

`reviewstuff review`, nested-directory invocations, and `review --dir <path>`
all load configuration from the selected repository root. Missing, blank, and
comment-only files use defaults. Invalid YAML or unsupported fields fail
closed. `reviewstuff.config.json`, `.reviewstuff.yml`, and other aliases are
not loaded.

Precedence is `CLI flags > repository configuration > workload/built-in
defaults`.

`workload` defaults to `standard`. Use `reviewstuff review --light` or
`reviewstuff review --workload light` to reduce only the request context
budget; engine, provider, model, timeout, concurrency, and finding criteria
remain unchanged. An explicit `review.requestBudget` remains authoritative even
when a CLI workload flag is present; reports show both the selected workload
and the actual resolved budget.

`privacy` defaults to `local-only`. A cloud transport must be explicitly
enabled with `--privacy cloud-allowed` or `review.privacy: cloud-allowed`
before any repository data can be sent to it.

Before an engine receives a normalized review request, reviewstuff replaces
recognized API-key formats, private-key blocks, and bounded high-entropy tokens
with deterministic redaction markers. Redaction diagnostics contain only
reason/count metadata. This is a best-effort safeguard for obvious secrets, not
a guarantee that arbitrary sensitive data cannot leave the machine; review
diffs and configuration before enabling a cloud transport.

Use `reviewstuff review --dry-run-request` to inspect the normalized request
without invoking the selected engine. Add `--json`
to emit only that `ReviewRequestV1` JSON document, which makes it suitable for
machine inspection. The preview is the exact redacted, budget-selected request
passed to `ReviewEngine`; request-budget token counts are estimates, and a
provider adapter may add a provider-specific envelope that is outside this
normalized-request preview.

## Development

```bash
bun install
bun run typecheck
bun run build
./dist/reviewstuff --version
./dist/reviewstuff --help
```

The build produces a standalone macOS arm64 executable at `dist/reviewstuff`.
