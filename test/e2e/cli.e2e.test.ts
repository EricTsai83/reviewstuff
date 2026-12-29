import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { chmod } from "node:fs/promises";
import packageJson from "../../package.json";
import {
  binaryPath,
  largeTextContent,
  makeRepository,
  makeTemporaryDirectory,
  runCliProcess,
  runProcess,
  runCli,
  runCliExpectingExit,
  runCliExpectingFailure,
  runGit,
  reportSummary,
  runSourceCliProcess,
} from "./cli-harness";

const commitConfig = async (cwd: string, contents: string) => {
  await Bun.write(`${cwd}/.reviewstuff.yaml`, contents);
  await runGit(cwd, ["add", ".reviewstuff.yaml"]);
  await runGit(cwd, ["commit", "--quiet", "-m", "set review policy"]);
};

const listRepositoryEntries = async (
  repository: string,
): Promise<ReadonlyArray<string>> => {
  const entries: Array<string> = [];

  for await (
    const entry of new Bun.Glob("**/*").scan({
      cwd: repository,
      dot: true,
      onlyFiles: false,
    })
  ) {
    if (entry !== ".git" && !entry.startsWith(".git/")) {
      entries.push(entry);
    }
  }

  return entries.sort();
};

describe("reviewstuff binary", () => {
  test("--version prints the package version", async () => {
    expect((await runCli(["--version"])).trim()).toBe(
      `reviewstuff v${packageJson.version}`,
    );
  });

  test("--help prints command documentation", async () => {
    const stdout = await runCli(["--help"]);

    expect(stdout).toContain("USAGE");
    expect(stdout).toContain("SUBCOMMANDS");
    expect(stdout).toContain("review");
  });

  test("unknown command exits with a validation error", async () => {
    const result = await runCliExpectingFailure(["unknown"]);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      'Unknown subcommand "unknown" for "reviewstuff"',
    );
    expect(result.stdout).toContain("USAGE");
  });

  test("review command reports a usage failure outside a git repository", async () => {
    const cwd = await FileSystem.FileSystem.pipe(
      Effect.flatMap((fs) =>
        fs.makeTempDirectory({ prefix: "reviewstuff-e2e-" }),
      ),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );

    const result = await runCliExpectingFailure(["review", "--engine", "fake"], { cwd });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Not a git repository");
  });

  test("review exits cleanly when the working tree has no changes", async () => {
    const cwd = await makeRepository();
    const terminal = await runCli(["review", "--engine", "fake"], { cwd });

    expect(terminal).toContain("No changes to review.");
    expect(terminal).toContain("Request budget:");

    expect(
      JSON.parse(await runCli(["review", "--engine", "fake", "--json"], { cwd })),
    ).toMatchObject({
      schemaVersion: 9,
      verdict: "no-issues",
      counts: { important: 0, nit: 0, preExisting: 0, dismissed: 0 },
      scope: { kind: "uncommitted" },
      privacy: {
        mode: "local-only",
        transport: "local",
        decision: "allowed",
      },
      coverage: { schemaVersion: 4, complete: true, files: [] },
      budget: {
        schemaVersion: 1,
        unit: "tokens",
        maxTokens: 128_000,
        selectedRequestTokens: 0,
        fitsBudget: true,
      },
      findings: [],
    });
  });

  test("review accepts CLI selection overrides over config", async () => {
    const cwd = await makeRepository();
    await commitConfig(cwd,
      [
        "review:",
        "  privacy: cloud-allowed",
        "  engine: configured-engine",
        "  provider: configured-provider",
        "  model: configured-model",
        "  timeoutMs: 10000",
        "  concurrency: 1",
        "",
      ].join("\n"),
    );

    const report = JSON.parse(
      await runCli(
        [
          "review",
          "--privacy",
          "local-only",
          "--engine",
          "fake",
          "--provider",
          "fake",
          "--model",
          "fake-reviewer-v1",
          "--timeout-ms",
          "120000",
          "--concurrency",
          "2",
          "--json",
        ],
        { cwd },
      ),
    ) as {
      schemaVersion: number;
      privacy: { mode: string; transport: string; decision: string };
      budget: { maxTokens: number; outputReserveTokens: number };
    };

    expect(report.schemaVersion).toBe(9);
    expect(report.budget).toMatchObject({
      maxTokens: 128_000,
      outputReserveTokens: 16_384,
    });
    expect(report.privacy).toEqual({
      mode: "local-only",
      transport: "local",
      decision: "allowed",
    });
  });

  test("invalid config does not expose rejected values or a stack trace", async () => {
    const cwd = await makeRepository();
    const rejectedValue = "sk-secret-value";
    await commitConfig(cwd,
      `review:\n  privacy: ${rejectedValue}\n`,
    );

    const result = await runCliExpectingFailure(["review", "--engine", "fake"], { cwd });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Invalid config file ");
    expect(result.stderr).toContain(".reviewstuff.yaml at review");
    expect(result.stderr).not.toContain(rejectedValue);
    expect(result.stderr).not.toContain("ConfigFileSchemaError");
    expect(result.stderr).not.toContain("at runReview");
  });

  test("rejects old API engine config even when a key is present", async () => {
    const cwd = await makeRepository();
    await commitConfig(cwd,
      "review:\n  engine: openai\n  model: gpt-example\n  privacy: cloud-allowed\n",
    );
    const result = await runCliExpectingFailure(["review"], {
      cwd,
      env: { ...process.env, OPENAI_API_KEY: "test-key" },
    });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unsupported review selection: engine=openai");
    expect(result.stderr).toContain("engine=codex-cli");
    expect(result.stderr).not.toContain("test-key");
  });

  test("unsupported engine selection fails instead of running the fake reviewer", async () => {
    const cwd = await makeRepository();
    const result = await runCliExpectingFailure(
      ["review", "--engine", "unsupported"],
      { cwd },
    );

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unsupported review selection");
    expect(result.stderr).toContain("engine=unsupported");
    expect(result.stderr).toContain("This build supports engine=fake");
  });

  test("default review includes staged, unstaged, and untracked text", async () => {
    const cwd = await makeRepository();
    await Bun.write(
      `${cwd}/staged.ts`,
      "// REVIEWSTUFF_FAKE_FINDING staged\n",
    );
    await runGit(cwd, ["add", "staged.ts"]);
    await Bun.write(
      `${cwd}/tracked.ts`,
      "export const initial = true;\n// REVIEWSTUFF_FAKE_FINDING unstaged\n",
    );
    await Bun.write(
      `${cwd}/untracked.ts`,
      "// REVIEWSTUFF_FAKE_FINDING untracked\n",
    );

    const report = JSON.parse(
      await runCli(["review", "--engine", "fake", "--json"], { cwd }),
    ) as {
      coverage: { files: ReadonlyArray<{ status: string }> };
      findings: ReadonlyArray<{ file: string }>;
    };

    expect(reportSummary(report)).toEqual({
      changedFiles: 3,
      reviewedFiles: 3,
      truncatedFiles: 0,
      skippedFiles: 0,
      findings: 3,
    });
    expect(report.findings.map((finding) => finding.file)).toEqual([
      "staged.ts",
      "tracked.ts",
      "untracked.ts",
    ]);
  });

  test("review reports what the sanitization boundary removed", async () => {
    const cwd = await makeRepository();
    await Bun.write(
      `${cwd}/credentials.ts`,
      [
        "// REVIEWSTUFF_FAKE_FINDING credentials",
        'export const apiKey = "sk-proj-A1b2C3d4E5f6G7h8I9j0K1l2";',
        'export const pem = "-----BEGIN PRIVATE KEY-----";',
        "",
      ].join("\n"),
    );

    const terminal = await runCliExpectingExit(["review", "--engine", "fake"], 2, { cwd });
    const report = JSON.parse(
      await runCliExpectingExit(["review", "--engine", "fake", "--json"], 2, { cwd }),
    ) as {
      redaction: {
        schemaVersion: number;
        totalRedactions: number;
        reasons: ReadonlyArray<{ reason: string; count: number }>;
      };
    };
    const request = JSON.parse(
      await runCli(["review", "--engine", "fake", "--dry-run-request", "--json"], { cwd }),
    ) as { context: { files: ReadonlyArray<{ patch: string }> } };

    expect(report.redaction.reasons).toEqual([
      { reason: "api-key", count: 1 },
      { reason: "private-key", count: 1 },
    ]);
    expect(report.redaction.totalRedactions).toBe(2);
    expect(terminal).toContain(
      "Redacted 2 secret(s) before sending: api-key 1, private-key 1.",
    );
    const patch = request.context.files[0]?.patch ?? "";
    expect(patch).not.toContain("sk-proj-A1b2C3d4E5f6G7h8I9j0K1l2");
    expect(patch).toContain("[REDACTED:api-key]");
    expect(patch).toContain("[REDACTED:private-key]");
  });

  test("a zero output reserve fails pointing at the config key", async () => {
    const cwd = await makeRepository();
    await commitConfig(cwd,
      [
        "review:",
        "  privacy: cloud-allowed",
        "  requestBudget:",
        "    maxTokens: 128000",
        "    fixedRequestOverheadTokens: 1024",
        "    outputReserveTokens: 0",
        "",
      ].join("\n"),
    );
    await Bun.write(`${cwd}/changed.ts`, "export const changed = true;\n");

    const result = await runCliExpectingFailure(
      ["review", "--engine", "codex-cli", "--model", "gpt-example"],
      { cwd },
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      "review.requestBudget.outputReserveTokens",
    );
    expect(result.stderr).not.toContain("maxOutputTokens");
  });

  test("blank string flags are rejected instead of treated as values", async () => {
    const cwd = await makeRepository();

    const result = await runCliExpectingFailure(
      ["review", "--engine", "fake", "--model", "   "],
      { cwd },
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("model must not be empty");
  });

  test("working-tree findings use net lines and unique IDs", async () => {
    const cwd = await makeRepository();
    const marker = "// REVIEWSTUFF_FAKE_FINDING";
    await Bun.write(`${cwd}/tracked.ts`, `${marker} first\nexport const initial = true;\n`);
    await runGit(cwd, ["add", "tracked.ts"]);
    await Bun.write(
      `${cwd}/tracked.ts`,
      `${marker} first\n${marker} second\nexport const initial = true;\n`,
    );

    const report = JSON.parse(
      await runCli(["review", "--engine", "fake", "--json"], { cwd }),
    ) as {
      findings: ReadonlyArray<{ id: string; startLine: number; endLine: number }>;
    };

    expect(report.findings.map((finding) => finding.startLine)).toEqual([1, 2]);
    expect(report.findings.map((finding) => finding.endLine)).toEqual([1, 2]);
    expect(report.findings.map((finding) => finding.id)).toEqual(["f1", "f2"]);
  });

  test("a quote that matches several lines is dropped, not guessed", async () => {
    const cwd = await makeRepository();
    const marker = "// REVIEWSTUFF_FAKE_FINDING repeated";
    await Bun.write(`${cwd}/repeated.ts`, `${marker}\n${marker}\n`);

    const report = JSON.parse(
      await runCliExpectingExit(["review", "--engine", "fake", "--fail-on", "important", "--json"], 2, { cwd }),
    ) as {
      findings: ReadonlyArray<unknown>;
      dropped: ReadonlyArray<{ reason: string; detail: string }>;
    };

    expect(report.findings).toEqual([]);
    expect(report.dropped).toEqual([
      expect.objectContaining({
        reason: "unanchored",
        detail: "The quoted code appears 2 times in the reviewed diff.",
      }),
      expect.objectContaining({ reason: "unanchored" }),
    ]);
  });

  test("pure renames do not report existing markers as added lines", async () => {
    const cwd = await makeRepository();
    await Bun.write(
      `${cwd}/old.ts`,
      "// REVIEWSTUFF_FAKE_FINDING existing\n",
    );
    await runGit(cwd, ["add", "old.ts"]);
    await runGit(cwd, ["commit", "--quiet", "-m", "add rename fixture"]);
    await runGit(cwd, ["mv", "old.ts", "new.ts"]);

    for (const args of [["review", "--engine", "fake", "--json"], ["review", "--engine", "fake", "--base", "HEAD", "--json"]]) {
      const report = JSON.parse(await runCli(args, { cwd })) as {
        coverage: { files: ReadonlyArray<{ status: string }> };
        findings: ReadonlyArray<unknown>;
      };

      expect(reportSummary(report)).toEqual({
        changedFiles: 1,
        reviewedFiles: 1,
        truncatedFiles: 0,
        skippedFiles: 0,
        findings: 0,
      });
      expect(report.findings).toEqual([]);
    }
  });

  test("review anchors literal paths at the repository root", async () => {
    const cwd = await makeRepository();
    await Bun.write(`${cwd}/:literal.ts`, "export const initial = true;\n");
    await runGit(cwd, ["--literal-pathspecs", "add", "--", ":literal.ts"]);
    await runGit(cwd, ["commit", "--quiet", "-m", "add literal path"]);
    await Bun.write(
      `${cwd}/:literal.ts`,
      "export const initial = true;\n// REVIEWSTUFF_FAKE_FINDING literal\n",
    );
    await Bun.write(
      `${cwd}/tracked.ts`,
      "export const initial = true;\n// REVIEWSTUFF_FAKE_FINDING root\n",
    );
    await FileSystem.FileSystem.pipe(
      Effect.flatMap((fs) => fs.makeDirectory(`${cwd}/nested`)),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );

    const report = JSON.parse(
      await runCli(["review", "--engine", "fake", "--json"], { cwd: `${cwd}/nested` }),
    ) as {
      coverage: { files: ReadonlyArray<{ status: string }> };
      findings: ReadonlyArray<{ file: string }>;
    };

    expect(reportSummary(report)).toEqual({
      changedFiles: 2,
      reviewedFiles: 2,
      truncatedFiles: 0,
      skippedFiles: 0,
      findings: 2,
    });
    expect(report.findings.map((finding) => finding.file)).toEqual([
      ":literal.ts",
      "tracked.ts",
    ]);
  });

  test("default review budgets oversized hunks without skipping small text diffs", async () => {
    const cwd = await makeRepository();
    const largeBase = `first line\n${"unchanged line\n".repeat(50_000)}`;
    await Bun.write(`${cwd}/large-staged.txt`, largeBase);
    await Bun.write(`${cwd}/large-unstaged.txt`, largeBase);
    await runGit(cwd, ["add", "large-staged.txt", "large-unstaged.txt"]);
    await runGit(cwd, ["commit", "--quiet", "-m", "add large fixtures"]);
    await Bun.write(
      `${cwd}/large-staged.txt`,
      `REVIEWSTUFF_FAKE_FINDING staged\n${"unchanged line\n".repeat(50_000)}`,
    );
    await runGit(cwd, ["add", "large-staged.txt"]);
    await Bun.write(
      `${cwd}/large-unstaged.txt`,
      `REVIEWSTUFF_FAKE_FINDING unstaged\n${"unchanged line\n".repeat(50_000)}`,
    );
    await Bun.write(
      `${cwd}/included.ts`,
      "// REVIEWSTUFF_FAKE_FINDING included\n",
    );
    await Bun.write(
      `${cwd}/binary.dat`,
      new Uint8Array([0, 1, 2, 3, 4]),
    );
    await Bun.write(
      `${cwd}/large.txt`,
      `REVIEWSTUFF_FAKE_FINDING\n${largeTextContent(600 * 1024, "oversized")}`,
    );

    // Budget-truncated files leave the conclusion untrustworthy: exit 2.
    const report = JSON.parse(
      await runCliExpectingExit(["review", "--engine", "fake", "--json"], 2, { cwd }),
    ) as {
      coverage: {
        complete: boolean;
        files: ReadonlyArray<{
          path: string;
          status: "reviewed" | "truncated" | "skipped";
          reason?: string;
        }>;
      };
      findings: ReadonlyArray<{ file: string }>;
    };

    expect(reportSummary(report)).toEqual({
      changedFiles: 5,
      reviewedFiles: 3,
      truncatedFiles: 0,
      skippedFiles: 2,
      findings: 3,
    });
    expect(report.coverage.complete).toBe(false);
    expect(
      report.coverage.files.map(({ path, status, reason }) => ({
        path,
        status,
        ...(reason === undefined ? {} : { reason }),
      })),
    ).toEqual([
      { path: "binary.dat", status: "skipped", reason: "binary" },
      { path: "included.ts", status: "reviewed" },
      { path: "large-staged.txt", status: "reviewed" },
      { path: "large-unstaged.txt", status: "reviewed" },
      { path: "large.txt", status: "skipped", reason: "request-budget" },
    ]);
    expect(report.findings.map((finding) => finding.file)).toEqual([
      "included.ts",
      "large-staged.txt",
      "large-unstaged.txt",
    ]);
  });
});

describe("request preview", () => {
  test("--dry-run-request --json emits one redacted request and writes nothing", async () => {
    const repository = await makeRepository();
    const apiKey = "sk-proj-C1l2I3p4R5e6V7i8E9w0A1b2";
    const sourcePath = `${repository}/preview.ts`;
    const source = `export const token = "${apiKey}";\n`;
    await Bun.write(sourcePath, source);
    const entriesBefore = await listRepositoryEntries(repository);

    const result = await runSourceCliProcess(
      ["review", "--engine", "fake", "--dry-run-request", "--json"],
      { cwd: repository },
    );
    const request = JSON.parse(result.stdout) as {
      schemaVersion: number;
      context: {
        files: ReadonlyArray<{ path: string; patch: string }>;
      };
    };

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(request.schemaVersion).toBe(2);
    expect(request.context.files.map((file) => file.path)).toEqual([
      "preview.ts",
    ]);
    expect(request.context.files[0]?.patch).toContain("[REDACTED:api-key]");
    expect(result.stdout).not.toContain(apiKey);
    expect(await listRepositoryEntries(repository)).toEqual(entriesBefore);
    expect(await Bun.file(sourcePath).text()).toBe(source);
  });

  test("--dry-run-request uses the normal failure exit policy", async () => {
    const repository = await makeRepository();
    await commitConfig(repository,
      "review:\n  engine: unsupported\n",
    );

    const result = await runSourceCliProcess(
      ["review", "--dry-run-request", "--json"],
      { cwd: repository },
    );

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Unsupported review selection");
  });

  test("--dry-run-request previews Codex without credentials or cloud authorization", async () => {
    const repository = await makeRepository();
    await Bun.write(
      `${repository}/preview-codex.ts`,
      "export const previewCodex = true;\n",
    );

    const result = await runCliProcess(
      [
        "review",
        "--dry-run-request",
        "--engine",
        "codex-cli",
        "--model",
        "gpt-example",
        "--json",
      ],
      { cwd: repository },
    );
    const request = JSON.parse(result.stdout) as {
      options: { model: string };
    };

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(request.options.model).toBe("gpt-example");
  });
});

describe("repository selection", () => {
  test("uses the committed policy even when the working copy changes", async () => {
    const cwd = await makeRepository();
    await commitConfig(cwd, "review:\n  failOn: important\n");
    await Bun.write(`${cwd}/.reviewstuff.yaml`, "review:\n  engine: fake\n");
    await Bun.write(`${cwd}/new.ts`, "// REVIEWSTUFF_FAKE_FINDING new\n");
    await runGit(cwd, ["add", ".reviewstuff.yaml"]);
    const result = await runCliProcess(["review", "--engine", "fake"], { cwd });
    expect(result.exitCode, result.stderr).toBe(1);
  });

  test("only a CLI flag can select the test engine", async () => {
    const cwd = await makeRepository();
    await commitConfig(cwd, "review:\n  engine: fake\n");
    const result = await runCliProcess(["review"], { cwd });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("Remove engine: fake");
  });

  test("nested cwd resolves root config and root-relative diff paths", async () => {
    const repository = await makeRepository();
    const nested = `${repository}/nested/deeper`;
    await FileSystem.FileSystem.pipe(
      Effect.flatMap((fs) => fs.makeDirectory(nested, { recursive: true })),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );
    await commitConfig(repository,
      [
        "review:",
        "  requestBudget:",
        "    maxTokens: 100",
        "    fixedRequestOverheadTokens: 0",
        "    outputReserveTokens: 50",
        "",
      ].join("\n"),
    );
    await Bun.write(
      `${repository}/root-change.ts`,
      "// REVIEWSTUFF_FAKE_FINDING root\n",
    );

    const result = await runSourceCliProcess(["review", "--engine", "fake", "--json"], {
      cwd: nested,
    });
    const report = JSON.parse(result.stdout) as {
      budget: { maxTokens: number };
      coverage: { files: ReadonlyArray<{ path: string }> };
    };

    // The 100-token budget from the root config truncates the review.
    expect(result.exitCode).toBe(2);
    expect(report.budget.maxTokens).toBe(100);
    expect(report.coverage.files.map((file) => file.path)).toEqual([
      "root-change.ts",
    ]);
  });

  test("--dir uses config and diff from the same selected repository", async () => {
    const currentRepository = await makeRepository();
    const selectedRepository = await makeRepository();
    await commitConfig(currentRepository,
      "review:\n  privacy: invalid\n",
    );
    await commitConfig(selectedRepository,
      "review:\n  privacy: local-only\n",
    );
    await Bun.write(
      `${selectedRepository}/selected.ts`,
      "// REVIEWSTUFF_FAKE_FINDING selected\n",
    );

    const result = await runSourceCliProcess(
      ["review", "--engine", "fake", "--dir", selectedRepository, "--json"],
      { cwd: currentRepository },
    );
    const report = JSON.parse(result.stdout) as {
      findings: ReadonlyArray<{ file: string }>;
    };

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(report.findings.map((finding) => finding.file)).toEqual([
      "selected.ts",
    ]);
  });

  test("invalid repository-root YAML fails closed without exposing values", async () => {
    const repository = await makeRepository();
    const rejectedValue = "sk-secret-parser-value";
    await commitConfig(repository,
      `review: [${rejectedValue}\n`,
    );

    const result = await runSourceCliProcess(["review", "--engine", "fake"], { cwd: repository });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("Invalid YAML config file ");
    expect(result.stderr).toContain(".reviewstuff.yaml at line");
    expect(result.stderr).not.toContain(rejectedValue);
    expect(result.stderr).not.toContain("ConfigFileParseError");
    expect(result.stderr).not.toContain("at runReview");
  });

  test("invalid typed config does not expose rejected literals", async () => {
    const repository = await makeRepository();
    const rejectedValue = "sk-secret-privacy-value";
    await commitConfig(repository,
      `review:\n  privacy: ${rejectedValue}\n`,
    );

    const result = await runSourceCliProcess(["review", "--engine", "fake"], { cwd: repository });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(".reviewstuff.yaml at review.privacy");
    expect(result.stderr).toContain("Expected local-only or cloud-allowed.");
    expect(result.stderr).not.toContain(rejectedValue);
    expect(result.stderr).not.toContain("ConfigFileSchemaError");
  });

  test("legacy config filenames are ignored", async () => {
    const repository = await makeRepository();
    await Bun.write(
      `${repository}/reviewstuff.config.json`,
      JSON.stringify({ review: { engine: "wrong-legacy-repository" } }),
    );
    await Bun.write(
      `${repository}/.reviewstuff.yml`,
      "review:\n  engine: wrong-yml-alias\n",
    );

    const result = await runSourceCliProcess(["review", "--engine", "fake", "--json"], {
      cwd: repository,
    });
    const report = JSON.parse(result.stdout) as {
      budget: { maxTokens: number };
      coverage: { files: ReadonlyArray<{ path: string }> };
    };

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(report.budget.maxTokens).toBe(128_000);
    expect(report.coverage.files.map((file) => file.path)).toEqual([
      ".reviewstuff.yml",
      "reviewstuff.config.json",
    ]);
  });

  test("--dir canonicalizes a symlinked nested repository path", async () => {
    const repository = await makeRepository();
    const nested = `${repository}/nested`;
    const linksDirectory = await FileSystem.FileSystem.pipe(
      Effect.flatMap((fs) =>
        fs.makeTempDirectory({ prefix: "reviewstuff-links-" })
      ),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );
    const repositoryLink = `${linksDirectory}/repository`;
    await FileSystem.FileSystem.pipe(
      Effect.flatMap((fs) =>
        fs.makeDirectory(nested).pipe(
          Effect.andThen(fs.symlink(repository, repositoryLink)),
        )
      ),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );
    await Bun.write(
      `${repository}/symlinked.ts`,
      "// REVIEWSTUFF_FAKE_FINDING symlinked\n",
    );

    const result = await runSourceCliProcess([
      "review",
      "--engine",
      "fake",
      "--dir",
      `${repositoryLink}/nested`,
      "--json",
    ]);
    const report = JSON.parse(result.stdout) as {
      findings: ReadonlyArray<{ file: string }>;
    };

    expect(result.exitCode).toBe(0);
    expect(report.findings.map((finding) => finding.file)).toEqual([
      "symlinked.ts",
    ]);
  });

  test("--dir rejects non-repositories, missing paths, and bare repositories", async () => {
    const nonRepository = await FileSystem.FileSystem.pipe(
      Effect.flatMap((fs) =>
        fs.makeTempDirectory({ prefix: "reviewstuff-non-repo-" })
      ),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );
    const missingRepository = `${nonRepository}/missing`;
    const bareRepository = await FileSystem.FileSystem.pipe(
      Effect.flatMap((fs) =>
        fs.makeTempDirectory({ prefix: "reviewstuff-bare-" })
      ),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );
    await runGit(bareRepository, ["init", "--bare", "--quiet"]);

    const [nonRepositoryResult, missingResult, bareResult] = await Promise.all([
      runSourceCliProcess(["review", "--engine", "fake", "--dir", nonRepository]),
      runSourceCliProcess(["review", "--engine", "fake", "--dir", missingRepository]),
      runSourceCliProcess(["review", "--engine", "fake", "--dir", bareRepository]),
    ]);

    expect(nonRepositoryResult.exitCode).toBe(2);
    expect(nonRepositoryResult.stderr).toContain("Not a git repository");
    expect(missingResult.exitCode).toBe(2);
    expect(missingResult.stderr).toContain(
      `Repository path does not exist: ${missingRepository}.`,
    );
    expect(bareResult.exitCode).toBe(2);
    expect(bareResult.stderr).toContain(
      "The selected repository is not a Git working tree.",
    );
  });
});

describe("review exit-code contract", () => {
  const withFinding = async (): Promise<string> => {
    const cwd = await makeRepository();
    // The fake engine reports each marker as an important finding.
    await Bun.write(`${cwd}/finding.ts`, "// REVIEWSTUFF_FAKE_FINDING gate\n");
    return cwd;
  };

  test("findings do not change the exit code without --fail-on", async () => {
    const cwd = await withFinding();

    const result = await runCliProcess(["review", "--engine", "fake", "--json"], {
      cwd,
    });

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).findings).toHaveLength(1);
  });

  test("a finding at the threshold exits 1 for both human and JSON output", async () => {
    const cwd = await withFinding();

    const human = await runCliProcess(
      ["review", "--engine", "fake", "--fail-on", "important"],
      { cwd },
    );
    const json = await runCliProcess(
      ["review", "--engine", "fake", "--fail-on", "important", "--json"],
      { cwd },
    );
    const ungated = await runCliProcess(["review", "--engine", "fake", "--json"], {
      cwd,
    });

    expect(human.exitCode).toBe(1);
    expect(human.stdout).toContain(
      "Result: 1 finding(s) at or above severity important (exit code 1).",
    );
    expect(json.exitCode).toBe(1);
    // The gate lives only in the exit code; the report is unchanged.
    expect(json.stdout).toBe(ungated.stdout);
  });

  test("a review without gated findings passes", async () => {
    const cwd = await makeRepository();
    await Bun.write(`${cwd}/clean.ts`, "export const clean = true;\n");

    const result = await runCliProcess(
      ["review", "--engine", "fake", "--fail-on", "nit"],
      { cwd },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(
      "Result: passed. No finding at or above severity nit.",
    );
  });

  test("review.failOn in config gates", async () => {
    const cwd = await withFinding();
    await commitConfig(cwd,
      "review:\n  failOn: nit\n",
    );

    const configured = await runCliProcess(["review", "--engine", "fake", "--json"], { cwd });

    expect(configured.exitCode).toBe(1);
  });

  test("an invalid review.failOn is a config error", async () => {
    const cwd = await makeRepository();
    await commitConfig(cwd,
      "review:\n  failOn: severe\n",
    );

    const result = await runCliProcess(["review"], { cwd });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      "at review.failOn: Expected important or nit.",
    );
  });

  test("an incomplete review exits 2 even without --fail-on", async () => {
    const cwd = await makeRepository();
    await commitConfig(cwd,
      [
        "review:",
        "  requestBudget:",
        "    maxTokens: 100",
        "    fixedRequestOverheadTokens: 0",
        "    outputReserveTokens: 0",
        "",
      ].join("\n"),
    );
    await Bun.write(`${cwd}/large.ts`, largeTextContent(4_000, "budget"));

    const result = await runCliProcess(["review", "--engine", "fake"], { cwd });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toContain("Result: no trustworthy conclusion.");
  });

  test("a skipped binary file does not make the review incomplete", async () => {
    const cwd = await makeRepository();
    await Bun.write(`${cwd}/image.png`, new Uint8Array([0, 1, 2, 3]));

    const result = await runCliProcess(["review", "--engine", "fake", "--json"], {
      cwd,
    });

    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).coverage.files).toEqual([
      {
        path: "image.png",
        source: "untracked",
        status: "skipped",
        reason: "binary",
      },
    ]);
  });

  test("a review without a configured engine exits 2 instead of using fake", async () => {
    const cwd = await withFinding();

    const result = await runCliProcess(["review", "--json"], { cwd });

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("No review engine is configured.");
    expect(result.stderr).toContain("--engine fake");
  });

  test.each([
    [["review", "--no-such-flag"]],
    [["review", "--fail-on", "severe"]],
    [["no-such-command"]],
  ])("usage error %p exits 2, not the findings code", async (args) => {
    const cwd = await makeRepository();

    const result = await runCliProcess(args, { cwd });

    expect(result.exitCode).toBe(2);
  });

  test.each([[["--help"]], [["review", "--help"]], [["--version"]]])(
    "%p exits 0",
    async (args) => {
      const result = await runCliProcess(args);

      expect(result.exitCode).toBe(0);
    },
  );
});

describe("report contract", () => {
  // Changing this file means changing the machine contract AI factories parse.
  // Update it only together with the schema version policy in plans/README.md.
  test("--json output matches the golden v9 report", async () => {
    const cwd = await makeRepository();
    await Bun.write(
      `${cwd}/cart.ts`,
      [
        "export function total(items) {",
        "  // REVIEWSTUFF_FAKE_FINDING golden",
        "  return items.length;",
        "}",
        "",
      ].join("\n"),
    );

    const stdout = await runCli(["review", "--engine", "fake", "--json"], { cwd });
    const golden = await Bun.file(
      `${import.meta.dir}/../fixtures/reports/review-report-v9-golden.json`,
    ).text();

    expect(stdout).toBe(golden);
  });
});

describe("codex-cli engine", () => {
  /**
   * A stand-in `codex` on PATH that behaves like `codex exec`: it consumes the
   * prompt on stdin, records its argv, and writes the final message to the
   * file named by `--output-last-message`.
   */
  const installFakeCodex = async (
    finalMessage: string,
    login = "Logged in using ChatGPT",
  ): Promise<string> => {
    const bin = await makeTemporaryDirectory("reviewstuff-fake-codex-");
    await Bun.write(`${bin}/message.json`, finalMessage);
    await Bun.write(`${bin}/login.txt`, login);
    await Bun.write(
      `${bin}/codex`,
      [
        "#!/bin/sh",
        'if [ "${CODEX_API_KEY+x}${OPENAI_API_KEY+x}" != "" ]; then exit 42; fi',
        'if [ "$1 $2" = "login status" ]; then',
        `  cat "${bin}/login.txt" >&2`,
        "  exit 0",
        "fi",
        `printf '%s\\n' "$@" > "${bin}/argv.txt"`,
        `cat > "${bin}/stdin.txt"`,
        'out=""',
        'while [ $# -gt 0 ]; do',
        '  if [ "$1" = "--output-last-message" ]; then out="$2"; fi',
        "  shift",
        "done",
        `cat "${bin}/message.json" > "$out"`,
        "",
      ].join("\n"),
    );
    await chmod(`${bin}/codex`, 0o755);
    return bin;
  };

  const withPath = (bin: string) => ({
    ...process.env,
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    CODEX_API_KEY: "ignored-codex-key",
    OPENAI_API_KEY: "ignored-openai-key",
  });

  test("a saved API login stops before sending the diff to codex exec", async () => {
    const cwd = await makeRepository();
    await Bun.write(`${cwd}/cart.ts`, "export const total = 0;\n");
    const bin = await installFakeCodex("", "Logged in using an API key: test-secret");
    const result = await runCliProcess(
      ["review", "--engine", "codex-cli", "--privacy", "cloud-allowed"],
      { cwd, env: withPath(bin) },
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("codex login");
    expect(result.stderr).not.toContain("test-secret");
    expect(await Bun.file(`${bin}/stdin.txt`).exists()).toBe(false);
  });

  test("reviews through codex exec and anchors the quoted code", async () => {
    const cwd = await makeRepository();
    await Bun.write(`${cwd}/cart.ts`, "let total = 0;\ntotal += item.price;\n");
    const bin = await installFakeCodex(JSON.stringify({
      findings: [{
        file: "cart.ts",
        snippet: "total += item.price;",
        title: "Skip items without a price",
        body: "An item without a price adds NaN to the total.",
        severity: "important",
        category: "correctness",
        confidence: 0.8,
      }],
    }));

    const result = await runCliProcess(
      [
        "review",
        "--engine",
        "codex-cli",
        "--privacy",
        "cloud-allowed",
        "--fail-on",
        "important",
        "--json",
      ],
      { cwd, env: withPath(bin) },
    );

    expect(result.exitCode, result.stderr).toBe(1);
    expect(JSON.parse(result.stdout).findings).toMatchObject([
      { file: "cart.ts", startLine: 2, endLine: 2, severity: "important" },
    ]);
    const argv = await Bun.file(`${bin}/argv.txt`).text();
    expect(argv).toContain("--disable\nshell_tool\n");
    expect(argv).toContain('-c\nforced_login_method="chatgpt"\n');
    expect(argv).not.toContain("item.price");
    expect(await Bun.file(`${bin}/stdin.txt`).text()).toContain("total += item.price;");
  });

  test("local-only refuses codex-cli before starting it", async () => {
    const cwd = await makeRepository();
    await Bun.write(`${cwd}/cart.ts`, "export const total = 0;\n");
    const bin = await installFakeCodex(JSON.stringify({ findings: [] }));

    const result = await runCliProcess(["review", "--engine", "codex-cli"], {
      cwd,
      env: withPath(bin),
    });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("privacy=local-only");
    expect(await Bun.file(`${bin}/argv.txt`).exists()).toBe(false);
  });
});

describe("branch review with --base", () => {
  test("uses the merge-base policy even if the branch changes it", async () => {
    const cwd = await makeRepository();
    await commitConfig(cwd, "review:\n  failOn: important\n");
    await runGit(cwd, ["branch", "policy-base"]);
    await commitConfig(cwd, "review: {}\n");
    await Bun.write(`${cwd}/new.ts`, "// REVIEWSTUFF_FAKE_FINDING new\n");
    const result = await runCliProcess(
      ["review", "--engine", "fake", "--base", "policy-base"], { cwd },
    );
    expect(result.exitCode, result.stderr).toBe(1);
  });

  test("reports committed changes even when the net working diff is empty", async () => {
    const cwd = await makeRepository();
    await Bun.write(`${cwd}/tracked.ts`, "export const initial = false;\n");
    await runGit(cwd, ["commit", "--quiet", "-am", "change initial"]);
    await Bun.write(`${cwd}/tracked.ts`, "export const initial = true;\n");
    const args = ["review", "--engine", "fake", "--base", "HEAD~1"];
    const output = await runCliExpectingExit([...args, "--json"], 2, { cwd });
    expect(JSON.parse(output)).toMatchObject({
      verdict: "incomplete",
      coverage: { complete: false, overlaidPaths: ["tracked.ts"], files: [] },
    });
    expect(await runCliExpectingExit(args, 2, { cwd })).toContain("committed change in tracked.ts");
  });

  const commitAll = async (cwd: string, message: string) => {
    await runGit(cwd, ["add", "-A"]);
    await runGit(cwd, ["commit", "--quiet", "-m", message]);
  };

  const revParse = async (cwd: string, revision: string) =>
    (await runProcess("git", ["rev-parse", revision], { cwd })).stdout.trim();

  const currentBranch = async (cwd: string) =>
    (await runProcess("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd }))
      .stdout.trim();

  /** main gains an upstream-only commit after `feature` branches off. */
  const divergedRepository = async () => {
    const cwd = await makeRepository();
    await runGit(cwd, ["branch", "-M", "main"]);
    await runGit(cwd, ["checkout", "--quiet", "-b", "feature"]);
    await Bun.write(`${cwd}/feature.ts`, "// REVIEWSTUFF_FAKE_FINDING committed\n");
    await Bun.write(`${cwd}/both.ts`, "export const step = 1;\n");
    await commitAll(cwd, "feature work");
    await runGit(cwd, ["checkout", "--quiet", "main"]);
    await Bun.write(`${cwd}/upstream.ts`, "export const upstream = true;\n");
    await commitAll(cwd, "upstream only");
    await runGit(cwd, ["checkout", "--quiet", "feature"]);
    return cwd;
  };

  test("a staged edit undone on disk leaves the committed version visible", async () => {
    const cwd = await divergedRepository();
    await Bun.write(`${cwd}/both.ts`, "export const step = 2;\n");
    await runGit(cwd, ["add", "both.ts"]);
    await Bun.write(`${cwd}/both.ts`, "export const step = 1;\n");
    const output = await runCli(["review", "--engine", "fake", "--base", "main", "--json"], { cwd });
    expect(JSON.parse(output).coverage.complete).toBe(true);
  });

  test("a local rename still overlaps the committed source path", async () => {
    const cwd = await divergedRepository();
    await runGit(cwd, ["mv", "both.ts", "renamed.ts"]);
    const output = await runCliExpectingExit(
      ["review", "--engine", "fake", "--base", "main", "--json"], 2, { cwd },
    );
    expect(JSON.parse(output).coverage.overlaidPaths).toEqual(["both.ts"]);
  });

  test("reviews commits, uncommitted edits, and untracked files since the merge base", async () => {
    const cwd = await divergedRepository();
    // The same file changed in a commit and again in the working tree.
    await Bun.write(`${cwd}/both.ts`, "export const step = 2;\n");
    await Bun.write(`${cwd}/untracked.ts`, "export const fresh = true;\n");

    const report = JSON.parse(
      await runCliExpectingExit(["review", "--engine", "fake", "--base", "main", "--json"], 2, { cwd }),
    ) as {
      scope: { kind: string; baseRef: string; mergeBase: string; head: string };
      coverage: { files: ReadonlyArray<{ path: string; source: string }> };
      findings: ReadonlyArray<{ file: string }>;
    };

    expect(report.scope).toEqual({
      kind: "branch",
      baseRef: "main",
      mergeBase: await revParse(cwd, "main~1"),
      head: await revParse(cwd, "HEAD"),
    });
    expect(report.coverage).toMatchObject({ complete: false, overlaidPaths: ["both.ts"] });
    // upstream.ts is only on main, so it is not part of this branch's changes,
    // and both.ts appears once even though a commit and the working tree changed it.
    expect(report.coverage.files.map(({ path, source }) => ({ path, source }))).toEqual([
      { path: "both.ts", source: "working-tree" },
      { path: "feature.ts", source: "working-tree" },
      { path: "untracked.ts", source: "untracked" },
    ]);
    expect(report.findings.map((finding) => finding.file)).toEqual(["feature.ts"]);
  });

  test("the terminal report names the merge base", async () => {
    const cwd = await divergedRepository();
    const mergeBase = await revParse(cwd, "main~1");

    const terminal = await runCli(["review", "--engine", "fake", "--base", "main"], { cwd });

    expect(terminal).toContain(
      `Scope: changes since the merge base ${mergeBase.slice(0, 12)} with main, through the working tree.`,
    );
  });

  test("a base equal to a clean HEAD has nothing to review", async () => {
    const cwd = await makeRepository();

    const terminal = await runCli(["review", "--engine", "fake", "--base", "HEAD"], { cwd });

    expect(terminal).toStartWith("No changes to review.");
  });

  test("works from a detached HEAD", async () => {
    const cwd = await divergedRepository();
    await runGit(cwd, ["checkout", "--quiet", "--detach", "feature"]);

    const report = JSON.parse(
      await runCli(["review", "--engine", "fake", "--base", "main", "--json"], { cwd }),
    ) as { findings: ReadonlyArray<{ file: string }> };

    expect(report.findings.map((finding) => finding.file)).toEqual(["feature.ts"]);
  });

  test.each([["no-such-branch"], ["--upload-pack=evil"]])(
    "an unknown base %p fails before any review",
    async (ref) => {
      const cwd = await makeRepository();

      const result = await runCliProcess(
        ["review", "--engine", "fake", `--base=${ref}`],
        { cwd },
      );

      expect(result.exitCode).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain("does not name a commit in this repository");
    },
  );

  test("a base with no shared history fails instead of falling back", async () => {
    const cwd = await makeRepository();
    const mainBranch = await currentBranch(cwd);
    await runGit(cwd, ["checkout", "--quiet", "--orphan", "unrelated"]);
    await runGit(cwd, ["rm", "-rf", "--quiet", "."]);
    await Bun.write(`${cwd}/other.ts`, "export const other = true;\n");
    await commitAll(cwd, "unrelated root");

    const result = await runCliProcess(
      ["review", "--engine", "fake", "--base", mainBranch],
      { cwd },
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("shares no history with HEAD");
  });

  test("a HEAD without commits cannot have a merge base", async () => {
    const cwd = await makeRepository();
    const mainBranch = await currentBranch(cwd);
    await runGit(cwd, ["checkout", "--quiet", "--orphan", "empty"]);

    const result = await runCliProcess(
      ["review", "--engine", "fake", "--base", mainBranch],
      { cwd },
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("HEAD has no commit yet");
  });
});
