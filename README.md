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
  privacy: cloud-allowed
  engine: openai
  model: gpt-5.5
  timeoutMs: 120000
  concurrency: 2
  failOn: high
```

An engine is required: without `review.engine` or `--engine`, `review` exits 2
instead of guessing. The `openai` engine needs a `model`, `OPENAI_API_KEY`, and
cloud transport (see `privacy` below). The `fake` engine only reports
`REVIEWSTUFF_FAKE_FINDING` markers and exists for tests; it is never selected
implicitly and must be chosen with `--engine fake` or `engine: fake`.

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

## Exit codes

AI pipelines and CI can branch on `reviewstuff review` without parsing output:

| Exit code | Meaning |
| --- | --- |
| `0` | The conclusion is trustworthy and no finding reaches the gate. |
| `1` | The conclusion is trustworthy and at least one finding is at or above `--fail-on` (or `review.failOn`). |
| `2` | There is no trustworthy conclusion: a changed file was not fully reviewed because of a resource limit (request budget, a diff over the size limit, or a diff that cannot be attributed to its file), the configuration is invalid or has no engine, the command failed, or it was used incorrectly. |

Without `--fail-on`, findings never change the exit code, but an incomplete
review still exits 2: it is never reported as a pass. A skipped binary file is
a policy exclusion and does not make the review incomplete. The gate lives only
in the exit code, so the `--json` report is identical with or without
`--fail-on`; the terminal output ends with a `Result:` line explaining a
non-zero code. `--dry-run-request` exits 0 when the preview is produced.

## Request preview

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
