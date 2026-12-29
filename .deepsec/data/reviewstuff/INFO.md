# reviewstuff

## What this codebase does

- `reviewstuff review` is a local TypeScript CLI built with Bun and Effect.
  Developers and automated pipelines invoke it to review Git changes.
- `GitService` collects tracked and untracked changes from a working tree.
  The optional `--base` flag extends the scope to a resolved merge base.
- `prepareReviewRequest` redacts content, selects hunks within a token budget,
  and constructs the normalized request consumed by review engines.
- `runGatedReview` produces a structured report and a separate exit decision.
  `previewReviewRequest` produces the request without invoking an engine.

The CLI is the only application entry point. There are no HTTP or RPC servers,
webhook receivers, queue consumers, scheduled jobs, or exposed agent tools.

## Auth shape

- Local execution relies on the invoking user's operating-system permissions.
  There are no application accounts, sessions, roles, or tenant boundaries.
- `resolveReviewConfig` applies CLI overrides over repository configuration,
  with `local-only` as the built-in privacy default.
- `decideReviewPrivacy` and `enforceReviewPrivacy` govern cloud transport.
  Both real engines require the resolved `cloud-allowed` policy.
- `ReviewEngineRegistry` resolves supported engine and provider combinations.
  The OpenAI adapter uses a bearer credential loaded through `Config.Redacted`.
- The Codex adapter delegates authentication to the installed Codex CLI.
  The explicitly selected fake engine runs locally without credentials.

## Threat model

- Repository contributors control reviewed paths, patch contents and potentially
  the root `.reviewstuff.yaml` configuration consumed by the reviewing process.
- Git and Codex are subprocess boundaries operating under the local account.
  `CommandRunner` handles their arguments, output limits, timeouts and cleanup.
- Cloud reviews transmit selected repository data to an external provider.
  Secret redaction is best effort and does not establish confidentiality.
- Model responses are external data. Their findings influence developer output
  and automated decisions after schema validation and local snippet matching.
- Pipeline consumers rely on accurate coverage, verdicts and exit decisions.
  Incomplete coverage takes precedence over severity-based gating.

## Project-specific patterns to flag

- Changes to configuration precedence or the transport classification used by
  `enforceReviewPrivacy` require explicit privacy-policy review.
- Preserve `parseYamlConfig` restrictions and strict `ReviewstuffConfigSchema`
  decoding when extending repository-controlled settings.
- Preserve Git argument separation, literal pathspecs, bounded subprocess output
  and the disabled external diff and text conversion mechanisms.
- Keep `redactReviewFileContents` before budget selection and the final
  `redactReviewRequestV2` pass over the complete normalized request.
- Preserve `decodeReviewOutputText`, `anchorFindings`, output escaping and
  `decideReviewExit` as distinct validation and reporting stages.

## Known false-positives

- The OpenAI HTTPS request is an outbound client operation. The application
  does not expose an HTTP endpoint requiring inbound authentication.
- The Codex subprocess is a restricted model invocation using a scratch
  directory, read-only sandbox, disabled shell tool and standard-input prompt.
- Request preview deliberately skips engine acquisition and cloud invocation.
  It still constructs the redacted, budget-selected request locally.
- `findingFingerprint` uses a non-cryptographic hash for finding identity and
  deduplication. It does not authenticate data or authorize operations.
- Binary exclusions preserve complete coverage by design. Oversized,
  unsupported and budget-truncated changes produce incomplete coverage.
