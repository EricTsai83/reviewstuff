# reviewstuff (work in progress)

Review Git changes through the locally installed Codex CLI and get a terminal
or JSON report. See the [product design](./docs/reference/reviewstuff-product-design.md).

## First review

Install Codex CLI (tested with 0.180.0) and run `codex login` once, choosing **Sign in with ChatGPT**.
If `codex login status` already reports a ChatGPT login, you can start here.

```bash
reviewstuff review --engine codex-cli --privacy cloud-allowed
```

Codex sends the selected, redacted changes to OpenAI. To inspect the request
locally first, run `reviewstuff review --engine codex-cli --dry-run-request`.

The compiled CLI skips automatic loading of the working directory's `.env`
and Bun configuration. No environment variables are required. Reviewstuff
checks the local ChatGPT login before passing a prompt to Codex and stops
if it cannot confirm that login. It excludes API keys from both Codex
commands. Your ChatGPT plan's usage limits and credit settings apply.

## Repository configuration

Each selected Git working-tree repository may contain one optional
`.reviewstuff.yaml` at its root:

```yaml
review:
  privacy: cloud-allowed
  engine: codex-cli
  timeoutMs: 120000
  concurrency: 2
  failOn: important
```

Set `review.engine` or pass `--engine` explicitly. For existing configurations,
replace `engine: openai` with `engine: codex-cli`. Omit `model` to use the
Codex default. Once the above configuration is committed to the review
baseline, run `reviewstuff review`.

Reviewstuff assembles the diff and runs `codex exec` in an empty temporary
directory with the prompt on stdin. It disables the shell, apps, plugins,
hooks, image tools, subagents, memory reads, and web search. The test engine
only reports lines containing `REVIEWSTUFF_FAKE_FINDING`. Select it explicitly
with `--engine fake`. A stored `engine: fake` is a configuration error.

Reviewstuff reads the root `.reviewstuff.yaml` from the selected repository's
`HEAD` for uncommitted reviews and the merge base for `--base` reviews.
Changes to that file are reviewed under the previous policy. To try settings
before committing them, use command-line flags. Missing, blank and comment-only
files use defaults, as do repositories without a first commit. Malformed
configuration, symlinks and read failures stop the review.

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
| `2` | The review is incomplete, the configuration is invalid, or the command failed. |

An incomplete review always exits 2. This includes budget or patch limits,
unattributable diffs, skipped binaries outside the recognized image, font,
audio and video extensions, private key redactions, and findings whose quotes
cannot be located uniquely. Review any withheld content locally.

For branch reviews, local edits to a path also changed in a branch commit can
hide the committed version. The report lists these paths in
`coverage.overlaidPaths` and returns an incomplete verdict, even if the net
diff is empty. Review a clean checkout to verify the committed version.

The threshold affects only the exit code. The JSON report is identical with
or without `--fail-on`. A successful `--dry-run-request` exits 0 because it
produces a preview.

## JSON report

`review --json` prints one `ReviewReportV9` document. The fields a pipeline
branches on are:

- `verdict`: `no-issues`, `issues-found`, or `incomplete`. `incomplete` means the
  review needs follow-up before it can be trusted.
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
reported at a guessed line. This makes the verdict incomplete even if every
file was covered. Duplicate findings alone do not affect the verdict.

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
