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
  privacy: cloud-allowed
  engine: openai
  model: gpt-5.5
  timeoutMs: 120000
  concurrency: 2
  failOn: important
```

An engine is required: without `review.engine` or `--engine`, `review` exits 2
instead of guessing. Two real engines are available, and both need cloud
transport (see `privacy` below):

- `openai` calls the OpenAI Responses API. It needs a `model` and
  `OPENAI_API_KEY`.
- `codex-cli` runs the installed Codex CLI (`codex exec`). Sign in once with
  `codex login` to use a ChatGPT plan during development, or set
  `CODEX_API_KEY` in CI; `model` is optional and defaults to Codex's own
  choice. reviewstuff still assembles the diff itself and runs Codex as a plain
  model call: in an empty temporary directory, with its shell tool, project
  instructions, user config, and rules disabled, and with the prompt on stdin.

```bash
codex login
reviewstuff review --engine codex-cli --privacy cloud-allowed
```
 The `fake` engine only reports
`REVIEWSTUFF_FAKE_FINDING` markers and exists for tests; it is never selected
implicitly and must be chosen with `--engine fake` or `engine: fake`.

`reviewstuff review`, nested-directory invocations, and `review --dir <path>`
all load configuration from the selected repository root. Missing, blank, and
comment-only files use defaults. Invalid YAML or unsupported fields fail
closed. `reviewstuff.config.json`, `.reviewstuff.yml`, and other aliases are
not loaded.

Precedence is `CLI flags > repository configuration > built-in defaults`.
`review.requestBudget` replaces the default request budget of 128,000 tokens.

`privacy` defaults to `local-only`. A cloud transport must be explicitly
enabled with `--privacy cloud-allowed` or `review.privacy: cloud-allowed`
before any repository data can be sent to it.

Before an engine receives a normalized review request, reviewstuff replaces
recognized API-key formats, private-key blocks, and bounded high-entropy tokens
with deterministic redaction markers. Redaction diagnostics contain only
reason/count metadata. This is a best-effort safeguard for obvious secrets, not
a guarantee that arbitrary sensitive data cannot leave the machine; review
diffs and configuration before enabling a cloud transport.

## Review scope

`reviewstuff review` reviews every change since `HEAD`: staged and unstaged
edits and untracked files. `reviewstuff review --base <ref>` reviews every change
since the merge base of `<ref>` and `HEAD`, through the working tree, so it also
covers the branch's commits. An AI loop that commits between rounds should use
`--base main` so earlier rounds' work stays in scope. reviewstuff never fetches;
an unknown ref, or a branch with no shared history, fails with exit code 2
instead of falling back to another range. The report's `scope` records the
resolved `mergeBase` and `head` so the range can be reproduced.

## Exit codes

AI pipelines and CI can branch on `reviewstuff review` without parsing output:

| Exit code | Meaning |
| --- | --- |
| `0` | The conclusion is trustworthy and no finding reaches the gate. |
| `1` | The conclusion is trustworthy and at least one finding is at or above `--fail-on` (or `review.failOn`): `important`, or `nit` to include nits. A `pre-existing` finding never gates. |
| `2` | There is no trustworthy conclusion: a changed file was not fully reviewed because of a resource limit (request budget, a diff over the size limit, or a diff that cannot be attributed to its file), the configuration is invalid or has no engine, the command failed, or it was used incorrectly. |

Without `--fail-on`, findings never change the exit code, but an incomplete
review still exits 2: it is never reported as a pass. A skipped binary file is
a policy exclusion and does not make the review incomplete. The gate lives only
in the exit code, so the `--json` report is identical with or without
`--fail-on`; the terminal output ends with a `Result:` line explaining a
non-zero code. `--dry-run-request` exits 0 when the preview is produced.

## JSON report

`review --json` prints one `ReviewReportV9` document. The fields a pipeline
branches on are:

- `verdict`: `no-issues`, `issues-found`, or `incomplete`. `incomplete` means a
  changed file was left out for a resource limit and is never a pass.
- `counts`: `important`, `nit`, `preExisting`, and `dismissed` findings.
- `findings`: each has an `id` unique within the report, a `fingerprint` that
  identifies the same problem across runs, a `severity`, a `title` and `body`,
  and the `file`, `startLine`, `endLine`, and `snippet` it concerns.
- `dropped`: candidate findings that were discarded, with a reason.
- `tier`, `final`, `round`, and `roundLimitReached`: every review is currently
  a final `standard` review in round 1.

Engines quote the code they comment on instead of giving line numbers.
reviewstuff locates the quote in the reviewed diff and computes the lines
itself; a quote that is missing from the diff, or that matches more than one
place, is moved to `dropped` with the reason `unanchored` instead of being
reported at a guessed line.

Adding an optional field does not change `schemaVersion`; changing or removing
a field does.

## Request preview

Use `reviewstuff review --dry-run-request` to inspect the normalized request
without invoking the selected engine. Add `--json`
to emit only that `ReviewRequestV2` JSON document, which makes it suitable for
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
