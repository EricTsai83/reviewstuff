import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Duration from "effect/Duration";
import {
  gitCommandArguments,
  gitCommandTimeoutMilliseconds,
  gitDiffTimeoutMilliseconds,
} from "../../src/git/git-command";
import {
  GitCommandError,
  GitExecutionError,
  GitInvalidOutputError,
  GitNotRepositoryError,
  GitRepositoryPathNotFoundError,
  GitService,
  GitUnmergedPathsError,
  GitWorkingTreeUnavailableError,
  layer,
} from "../../src/git/git-service";
import {
  CommandRunner,
  CommandStartError,
  type CommandResult,
  type Service,
  layer as commandRunnerLayer,
} from "../../src/platform/command-runner";
import { gitResult, makeGitRunnerFixture } from "./git-runner-fixture";

const detectRepository = ["rev-parse", "--is-inside-work-tree"] as const;
const resolveRepositoryRoot = ["rev-parse", "--show-toplevel"] as const;
const listStaged = [
  "diff",
  "--cached",
  "--find-copies-harder",
  "--name-status",
  "-z",
  "--diff-filter=ACDMRTUX",
  "--",
] as const;
const listUnstaged = [
  "diff",
  "--find-copies-harder",
  "--name-status",
  "-z",
  "--diff-filter=ACDMRTUX",
  "--",
] as const;
const listUntracked = [
  "ls-files",
  "--others",
  "--exclude-standard",
  "-z",
  "--",
] as const;
const resolveHead = [
  "rev-parse",
  "--verify",
  "--quiet",
  "HEAD^{commit}",
] as const;

const provideGit = (runner: Service) =>
  layer.pipe(
    Layer.provide(Layer.succeed(CommandRunner, runner)),
  );

const readDiff = (
  runner: Service,
  scope: "staged" | "working-tree",
) =>
  GitService.pipe(
    Effect.flatMap((git) =>
      git.resolveRepository().pipe(
        Effect.flatMap((repository) => git.readDiff(repository, scope)),
      )
    ),
    Effect.provide(provideGit(runner)),
  );

const resolveRepository = (
  runner: Service,
  candidatePath?: string,
) =>
  GitService.pipe(
    Effect.flatMap((git) => git.resolveRepository(candidatePath)),
    Effect.provide(provideGit(runner)),
  );

const addedPatch = (path: string, content = "export const added = true;") =>
  [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "index 0000000..1111111",
    "--- /dev/null",
    `+++ b/${path}`,
    "@@ -0,0 +1 @@",
    `+${content}`,
    "",
  ].join("\n");

const modifiedPatch = (path: string) =>
  [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1 +1 @@",
    "-old",
    "+new",
    "",
  ].join("\n");

const expectRepositoryPrelude = (
  fixture: ReturnType<typeof makeGitRunnerFixture>,
  stagedOutput = "",
) => {
  fixture.expectGit(detectRepository, gitResult("true\n"));
  fixture.expectGit(resolveRepositoryRoot, gitResult("/repo\n"));
  fixture.expectGit(listStaged, gitResult(stagedOutput));
};

describe("GitService orchestration", () => {
  test("resolves an explicit candidate to its canonical working-tree root", async () => {
    const fixture = makeGitRunnerFixture();
    const candidate = "/repo-link/nested";
    fixture.expectGit(
      ["-C", candidate, ...detectRepository],
      gitResult("true\n"),
    );
    fixture.expectGit(
      ["-C", candidate, ...resolveRepositoryRoot],
      gitResult("/canonical/repo\n"),
    );

    const repository = await resolveRepository(
      fixture.runner,
      candidate,
    ).pipe(Effect.runPromise);

    expect(repository).toEqual({ root: "/canonical/repo" });
    expect(fixture.requests.every((request) =>
      request.workingDirectory === undefined
    )).toBe(true);
    fixture.verify();
  });

  test.each([
    ["empty", ""],
    ["relative", "relative/repository\n"],
  ])("rejects an %s repository root", async (_kind, rootOutput) => {
    const fixture = makeGitRunnerFixture();
    fixture.expectGit(detectRepository, gitResult("true\n"));
    fixture.expectGit(resolveRepositoryRoot, gitResult(rootOutput));

    const error = await resolveRepository(fixture.runner).pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toEqual(
      new GitInvalidOutputError({
        operation: "resolve repository root",
        outputBytes: Buffer.byteLength(rootOutput),
      }),
    );
    fixture.verify();
  });

  test("maps a missing candidate path to a typed error", async () => {
    const fixture = makeGitRunnerFixture();
    const candidate = "/missing/repo";
    fixture.expectGit(
      ["-C", candidate, ...detectRepository],
      gitResult(
        "",
        128,
        `fatal: cannot change to '${candidate}': No such file or directory`,
      ),
    );

    const error = await resolveRepository(fixture.runner, candidate).pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toEqual(
      new GitRepositoryPathNotFoundError({ path: candidate }),
    );
    fixture.verify();
  });

  test("validates repository and pins the Git execution environment", async () => {
    const fixture = makeGitRunnerFixture();
    fixture.expectGit(
      detectRepository,
      gitResult("", 128, "fatal: not a git repository"),
    );

    const error = await readDiff(fixture.runner, "working-tree").pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toBeInstanceOf(GitNotRepositoryError);
    // An inherited repository location must not redirect the command, and
    // reviewing must not take optional index locks.
    expect(fixture.requests[0]?.environment).toEqual({
      LC_ALL: "C",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_DIFF_OPTS: undefined,
      GIT_DIR: undefined,
      GIT_WORK_TREE: undefined,
      GIT_COMMON_DIR: undefined,
      GIT_INDEX_FILE: undefined,
      GIT_OBJECT_DIRECTORY: undefined,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
      GIT_CEILING_DIRECTORIES: undefined,
      GIT_NAMESPACE: undefined,
    });
    expect(fixture.requests[0]?.args).toEqual([
      ...gitCommandArguments,
      ...detectRepository,
    ]);
    fixture.verify();
  });

  test("rejects a repository without a working tree", async () => {
    const fixture = makeGitRunnerFixture();
    fixture.expectGit(detectRepository, gitResult("false\n"));

    const error = await readDiff(fixture.runner, "staged").pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toBeInstanceOf(GitWorkingTreeUnavailableError);
    fixture.verify();
  });

  test("rejects malformed repository detection output using UTF-8 bytes", async () => {
    const fixture = makeGitRunnerFixture();
    const stdout = "錯誤\n";
    fixture.expectGit(detectRepository, gitResult(stdout));

    const error = await readDiff(fixture.runner, "staged").pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toBeInstanceOf(GitInvalidOutputError);
    if (!(error instanceof GitInvalidOutputError)) {
      throw new Error("Expected GitInvalidOutputError");
    }
    expect(error.outputBytes).toBe(Buffer.byteLength(stdout));
    fixture.verify();
  });

  test("preserves unexpected repository detection failures", async () => {
    const fixture = makeGitRunnerFixture();
    fixture.expectGit(
      detectRepository,
      gitResult(
        "",
        128,
        "fatal: detected dubious ownership; configure safe.directory",
      ),
    );

    const error = await readDiff(fixture.runner, "staged").pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toBeInstanceOf(GitCommandError);
    if (!(error instanceof GitCommandError)) {
      throw new Error("Expected GitCommandError");
    }
    expect(error.operation).toBe("detect git repository");
    expect(error.failure).toBe("unsafe-repository");
    fixture.verify();
  });

  test("collects only the staged flow for staged scope", async () => {
    const fixture = makeGitRunnerFixture();
    expectRepositoryPrelude(fixture, "A\0staged.ts\0");
    fixture.expectGit(
      (args) =>
        args[0] === "diff" &&
        args.includes("--cached") &&
        args.includes("staged.ts"),
      gitResult(addedPatch("staged.ts")),
      "staged patch",
    );

    const diff = await readDiff(fixture.runner, "staged").pipe(
      Effect.runPromise,
    );

    expect(diff.files[0]).toMatchObject({
      kind: "text",
      path: "staged.ts",
      source: "staged",
      status: "A",
      hunks: [{ oldLineCount: 0, newLineCount: 1 }],
    });
    fixture.verify();
  });

  test("combines tracked and untracked working-tree patches", async () => {
    const fixture = makeGitRunnerFixture();
    expectRepositoryPrelude(fixture, "M\0tracked.ts\0");
    fixture.expectGit(listUnstaged, gitResult("M\0tracked.ts\0"));
    fixture.expectGit(listUntracked, gitResult("new.ts\0"));
    fixture.expectGit(resolveHead, gitResult("a".repeat(40)));
    fixture.expectGit(
      (args) =>
        args[0] === "diff" &&
        args[1] === "HEAD" &&
        args.includes("--name-status"),
      gitResult("M\0tracked.ts\0"),
      "normalized working-tree changes",
    );
    fixture.expectGit(
      (args) =>
        args[0] === "diff" &&
        args.includes("HEAD") &&
        args.filter((argument) => argument === "tracked.ts").length === 1,
      gitResult(modifiedPatch("tracked.ts")),
      "merged tracked patch",
    );
    fixture.expectGit(
      (args) =>
        args[0] === "diff" &&
        args.includes("--no-index") &&
        args.includes("new.ts"),
      gitResult(addedPatch("new.ts"), 1),
      "untracked patch",
    );

    const diff = await readDiff(fixture.runner, "working-tree").pipe(
      Effect.runPromise,
    );

    expect(diff.files).toMatchObject([
      {
        kind: "text",
        path: "tracked.ts",
        source: "working-tree",
        status: "M",
      },
      { kind: "text", path: "new.ts", source: "untracked", status: "A" },
    ]);
    fixture.verify();
  });

  test("uses the repository-format empty tree in an unborn repository", async () => {
    const fixture = makeGitRunnerFixture();
    const emptyTreeObjectId = "b".repeat(64);
    expectRepositoryPrelude(fixture, "A\0file.ts\0");
    fixture.expectGit(listUnstaged, gitResult(""));
    fixture.expectGit(listUntracked, gitResult(""));
    fixture.expectGit(resolveHead, gitResult("", 1));
    fixture.expectGit(
      ["hash-object", "-t", "tree", "/dev/null"],
      gitResult(`${emptyTreeObjectId}\n`),
    );
    fixture.expectGit(
      (args) =>
        args[0] === "diff" &&
        args[1] === emptyTreeObjectId &&
        args.includes("--name-status"),
      gitResult("A\0file.ts\0"),
      "initial working-tree changes",
    );
    fixture.expectGit(
      (args) =>
        args[0] === "diff" &&
        args.includes(emptyTreeObjectId) &&
        args.includes("file.ts"),
      gitResult(addedPatch("file.ts")),
      "initial tracked patch",
    );

    const diff = await readDiff(fixture.runner, "working-tree").pipe(
      Effect.runPromise,
    );

    expect(diff.files[0]?.path).toBe("file.ts");
    fixture.verify();
  });

  test("budgets whole-tree scans separately from metadata commands", async () => {
    const fixture = makeGitRunnerFixture();
    expectRepositoryPrelude(fixture, "M\0tracked.ts\0");
    fixture.expectGit(listUnstaged, gitResult(""));
    fixture.expectGit(listUntracked, gitResult(""));
    fixture.expectGit(resolveHead, gitResult(`${"a".repeat(40)}\n`));
    fixture.expectGit(
      (args) => args[0] === "diff" && args.includes("--name-status"),
      gitResult("M\0tracked.ts\0"),
      "working-tree changes",
    );
    fixture.expectGit(
      (args) => args[0] === "diff" && args.includes("tracked.ts"),
      gitResult(modifiedPatch("tracked.ts")),
      "tracked patch",
    );

    await readDiff(fixture.runner, "working-tree").pipe(Effect.runPromise);

    // Whole-tree scans run copy detection or walk the working tree, so they get
    // the diff budget; short metadata commands must stay on the 10s budget.
    const timeoutFor = (
      matches: (args: ReadonlyArray<string>) => boolean,
    ): ReadonlyArray<Duration.Input> =>
      fixture.requests
        .filter((request) => matches(request.args ?? []))
        .map((request) => request.timeout);

    expect(timeoutFor((args) => args.includes("diff"))).toEqual([
      gitDiffTimeoutMilliseconds,
      gitDiffTimeoutMilliseconds,
      gitDiffTimeoutMilliseconds,
      gitDiffTimeoutMilliseconds,
    ]);
    expect(timeoutFor((args) => args.includes("ls-files"))).toEqual([
      gitDiffTimeoutMilliseconds,
    ]);
    expect(timeoutFor((args) => args.includes("rev-parse"))).toEqual([
      gitCommandTimeoutMilliseconds,
      gitCommandTimeoutMilliseconds,
      gitCommandTimeoutMilliseconds,
    ]);
    fixture.verify();
  });

  test("fails before patch collection when conflicts exist", async () => {
    const fixture = makeGitRunnerFixture();
    expectRepositoryPrelude(fixture, "U\0z.ts\0");
    fixture.expectGit(listUnstaged, gitResult("U\0b.ts\0U\0z.ts\0"));

    const error = await readDiff(fixture.runner, "working-tree").pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toBeInstanceOf(GitUnmergedPathsError);
    if (!(error instanceof GitUnmergedPathsError)) {
      throw new Error("Expected GitUnmergedPathsError");
    }
    expect(error.paths).toEqual(["b.ts", "z.ts"]);
    fixture.verify();
  });

  test("keeps an unmerged path visible when a listing repeats it", async () => {
    const fixture = makeGitRunnerFixture();
    expectRepositoryPrelude(fixture);
    // Git lists a conflicted path twice in one unstaged listing, and the
    // per-path deduplication must not drop the unmerged entry.
    fixture.expectGit(listUnstaged, gitResult("M\0c.ts\0U\0c.ts\0"));

    const error = await readDiff(fixture.runner, "working-tree").pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toBeInstanceOf(GitUnmergedPathsError);
    if (!(error instanceof GitUnmergedPathsError)) {
      throw new Error("Expected GitUnmergedPathsError");
    }
    expect(error.paths).toEqual(["c.ts"]);
    fixture.verify();
  });

  test("preserves typed command failures at the orchestration boundary", async () => {
    const fixture = makeGitRunnerFixture();
    const runnerError = new CommandStartError({
      program: "git",
      cause: new Error("spawn failed"),
    });
    fixture.expectGit(detectRepository, runnerError);

    const error = await readDiff(fixture.runner, "working-tree").pipe(
      Effect.flip,
      Effect.runPromise,
    );

    expect(error).toBeInstanceOf(GitExecutionError);
    if (!(error instanceof GitExecutionError)) {
      throw new Error("Expected GitExecutionError");
    }
    expect(error.failure).toBe("command-start");
    expect(error.cause).toBe(runnerError);
    fixture.verify();
  });
});

const commandRunnerLive = commandRunnerLayer.pipe(
  Layer.provide(BunServices.layer),
);
const cliSourcePath = `${process.cwd()}/src/cli.ts`;

const runGit = (
  workingDirectory: string,
  args: ReadonlyArray<string>,
  expectedExitCodes: ReadonlySet<number> = new Set([0]),
): Effect.Effect<void, unknown> =>
  CommandRunner.pipe(
    Effect.flatMap((runner) =>
      runner.run({
        program: "git",
        args,
        workingDirectory,
        timeout: 10_000,
        maxOutputBytes: 4 * 1024 * 1024,
      }),
    ),
    Effect.flatMap((commandResult) =>
      expectedExitCodes.has(commandResult.exitCode)
        ? Effect.void
        : Effect.fail(
            new Error(`Git fixture setup failed with ${commandResult.exitCode}`),
          ),
    ),
    Effect.provide(commandRunnerLive),
  );

describe("GitService temporary repository integration", () => {
  test("preserves copy status, score, and source identity", async () => {
    const repository = await FileSystem.FileSystem.pipe(
      Effect.flatMap((fileSystem) =>
        fileSystem.makeTempDirectory({ prefix: "reviewstuff-git-copy-" })
      ),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );

    await runGit(repository, ["init", "--quiet"]).pipe(Effect.runPromise);
    await runGit(repository, ["config", "user.email", "test@example.com"])
      .pipe(Effect.runPromise);
    await runGit(repository, ["config", "user.name", "Test"])
      .pipe(Effect.runPromise);
    const original = "export const copied = true;\n";
    await Bun.write(`${repository}/original.ts`, original);
    await runGit(repository, ["add", "original.ts"]).pipe(Effect.runPromise);
    await runGit(repository, ["commit", "--quiet", "-m", "base"])
      .pipe(Effect.runPromise);
    await Bun.write(`${repository}/copy.ts`, original);
    await runGit(repository, ["add", "copy.ts"]).pipe(Effect.runPromise);

    const liveRunner = await CommandRunner.pipe(
      Effect.provide(commandRunnerLive),
      Effect.runPromise,
    );
    const repositoryRunner: Service = {
      run: (request) =>
        liveRunner.run({
          ...request,
          workingDirectory: request.workingDirectory ?? repository,
        }),
    };
    const diff = await readDiff(repositoryRunner, "staged").pipe(
      Effect.runPromise,
    );

    expect(diff.files).toEqual([{
      kind: "text",
      path: "copy.ts",
      previousPath: "original.ts",
      score: 100,
      source: "staged",
      status: "C",
      patch: [
        "diff --git a/original.ts b/copy.ts",
        "similarity index 100%",
        "copy from original.ts",
        "copy to copy.ts",
        "",
      ].join("\n"),
      fileHeader: [
        "diff --git a/original.ts b/copy.ts",
        "similarity index 100%",
        "copy from original.ts",
        "copy to copy.ts",
        "",
      ].join("\n"),
      hunks: [],
    }]);
  });

  test("blocks staged review when the repository has merge conflicts", async () => {
    const repository = await FileSystem.FileSystem.pipe(
      Effect.flatMap((fileSystem) =>
        fileSystem.makeTempDirectory({ prefix: "reviewstuff-git-conflict-" })
      ),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );

    await runGit(repository, ["init", "--quiet"]).pipe(Effect.runPromise);
    await runGit(repository, ["config", "user.email", "test@example.com"])
      .pipe(Effect.runPromise);
    await runGit(repository, ["config", "user.name", "Test"])
      .pipe(Effect.runPromise);
    await Bun.write(`${repository}/conflict.ts`, "export const side = 'base';\n");
    await runGit(repository, ["add", "conflict.ts"]).pipe(Effect.runPromise);
    await runGit(repository, ["commit", "--quiet", "-m", "base"])
      .pipe(Effect.runPromise);
    await runGit(repository, ["checkout", "--quiet", "-b", "side"])
      .pipe(Effect.runPromise);
    await Bun.write(`${repository}/conflict.ts`, "export const side = 'branch';\n");
    await runGit(repository, ["commit", "--quiet", "-am", "side"])
      .pipe(Effect.runPromise);
    await runGit(repository, ["checkout", "--quiet", "-"])
      .pipe(Effect.runPromise);
    await Bun.write(`${repository}/conflict.ts`, "export const side = 'main';\n");
    await runGit(repository, ["commit", "--quiet", "-am", "main"])
      .pipe(Effect.runPromise);
    await runGit(repository, ["merge", "side"], new Set([1])).pipe(
      Effect.runPromise,
    );

    const cliResult = await CommandRunner.pipe(
      Effect.flatMap((runner) =>
        runner.run({
          program: process.execPath,
          args: [cliSourcePath, "review", "--engine", "fake", "--staged"],
          workingDirectory: repository,
          timeout: 10_000,
          maxOutputBytes: 4 * 1024 * 1024,
        })
      ),
      Effect.provide(commandRunnerLive),
      Effect.runPromise,
    );

    expect(cliResult.exitCode).toBe(2);
    expect(cliResult.stdout).toBe("");
    expect(cliResult.stderr).toContain(
      "Review cannot start because unresolved merge conflicts exist:",
    );
    expect(cliResult.stderr).toContain("- conflict.ts");
    expect(cliResult.stderr).toContain(
      "Resolve and stage these files, or abort the merge/rebase, then run review again.",
    );
    expect(cliResult.stderr).not.toContain("Reviewed");
  });

  test("supports initial repositories, binary files, and large files", async () => {
    const repository = await FileSystem.FileSystem.pipe(
      Effect.flatMap((fileSystem) =>
        fileSystem.makeTempDirectory({ prefix: "reviewstuff-git-service-" })
      ),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );

    await runGit(repository, ["init", "--quiet"]).pipe(Effect.runPromise);
    await Bun.write(
      `${repository}/included.ts`,
      "export const included = true;\n",
    );
    await Bun.write(`${repository}/binary.dat`, new Uint8Array([0, 1, 2, 3]));
    await Bun.write(`${repository}/empty.txt`, "");
    await Bun.write(
      `${repository}/large.txt`,
      // Ordinary source lines: one huge token would be redacted before the
      // request budget measures it, so the file would no longer be skipped.
      `large\n${
        Array.from(
          { length: 12_000 },
          (_unused, index) => `export const large${index} = "sample line ${index}";`,
        ).join("\n")
      }\n`,
    );
    await runGit(repository, ["add", "--", "included.ts"]).pipe(
      Effect.runPromise,
    );

    const cliResult = await CommandRunner.pipe(
      Effect.flatMap((runner) =>
        runner.run({
          program: process.execPath,
          args: [cliSourcePath, "review", "--engine", "fake", "--json"],
          workingDirectory: repository,
          timeout: 10_000,
          maxOutputBytes: 4 * 1024 * 1024,
        })
      ),
      Effect.provide(commandRunnerLive),
      Effect.runPromise,
    );
    const report = JSON.parse(cliResult.stdout) as {
      readonly summary: {
        readonly changedFiles: number;
        readonly reviewedFiles: number;
        readonly truncatedFiles: number;
        readonly skippedFiles: number;
        readonly findings: number;
      };
      readonly coverage: {
        readonly complete: boolean;
        readonly files: ReadonlyArray<{
          readonly path: string;
          readonly source: "staged" | "working-tree" | "untracked";
          readonly status: "reviewed" | "truncated" | "skipped";
          readonly reason?: "binary" | "diff-too-large" | "unsupported-diff" | "request-budget";
          readonly selectedHunks?: number;
          readonly totalHunks?: number;
          readonly sizeBytes?: string;
          readonly limitBytes?: number;
        }>;
      };
    };

    // A file skipped for a resource limit leaves the conclusion untrustworthy.
    expect(cliResult.exitCode).toBe(2);
    expect(report.summary).toEqual({
      changedFiles: 4,
      reviewedFiles: 2,
      truncatedFiles: 0,
      skippedFiles: 2,
      findings: 0,
    });
    expect(report.coverage.complete).toBe(false);
    expect(report.coverage.files).toEqual([
      {
        path: "binary.dat",
        source: "untracked",
        status: "skipped",
        reason: "binary",
      },
      {
        path: "empty.txt",
        source: "untracked",
        status: "reviewed",
        selectedHunks: 0,
        totalHunks: 0,
      },
      {
        path: "included.ts",
        source: "working-tree",
        status: "reviewed",
        selectedHunks: 1,
        totalHunks: 1,
      },
      {
        path: "large.txt",
        source: "untracked",
        status: "skipped",
        reason: "request-budget",
        selectedHunks: 0,
        totalHunks: 1,
      },
    ]);
  });

  test("skips only files whose diff exceeds the Git output limit", async () => {
    const repository = await FileSystem.FileSystem.pipe(
      Effect.flatMap((fileSystem) =>
        fileSystem.makeTempDirectory({ prefix: "reviewstuff-git-service-" })
      ),
      Effect.provide(BunServices.layer),
      Effect.runPromise,
    );
    // About 5.5 MiB of ordinary lines, above the 4 MiB patch limit.
    const lines = (label: string) =>
      `${
        Array.from(
          { length: 150_000 },
          (_unused, index) => `export const ${label}${index} = "line ${index}";`,
        ).join("\n")
      }\n`;

    await runGit(repository, ["init", "--quiet"]).pipe(Effect.runPromise);
    await Bun.write(`${repository}/rewritten.txt`, lines("before"));
    await Bun.write(`${repository}/one-line.txt`, lines("same"));
    await Bun.write(`${repository}/normal.ts`, "export const value = 1;\n");
    await runGit(repository, ["add", "--", "."]).pipe(Effect.runPromise);
    await runGit(repository, [
      "-c",
      "user.name=reviewstuff",
      "-c",
      "user.email=reviewstuff@example.invalid",
      "commit",
      "--quiet",
      "-m",
      "initial",
    ]).pipe(Effect.runPromise);

    await Bun.write(`${repository}/rewritten.txt`, lines("after"));
    await Bun.write(
      `${repository}/one-line.txt`,
      lines("same").replace("same0 = ", "same0 = 1 + "),
    );
    await Bun.write(`${repository}/normal.ts`, "export const value = 2;\n");
    await Bun.write(`${repository}/untracked.txt`, lines("new"));

    const cliResult = await CommandRunner.pipe(
      Effect.flatMap((runner) =>
        runner.run({
          program: process.execPath,
          args: [cliSourcePath, "review", "--engine", "fake", "--json"],
          workingDirectory: repository,
          timeout: 60_000,
          maxOutputBytes: 4 * 1024 * 1024,
        })
      ),
      Effect.provide(commandRunnerLive),
      Effect.runPromise,
    );
    const report = JSON.parse(cliResult.stdout) as {
      readonly coverage: {
        readonly complete: boolean;
        readonly files: ReadonlyArray<{
          readonly path: string;
          readonly status: string;
          readonly reason?: string;
          readonly limitBytes?: number;
        }>;
      };
    };
    const byPath = new Map(
      report.coverage.files.map((file) => [file.path, file]),
    );

    // A file skipped for a resource limit leaves the conclusion untrustworthy.
    expect(cliResult.exitCode).toBe(2);
    expect(report.coverage.complete).toBe(false);
    expect(byPath.get("rewritten.txt")).toMatchObject({
      status: "skipped",
      reason: "diff-too-large",
      limitBytes: 4 * 1024 * 1024,
    });
    expect(byPath.get("untracked.txt")).toMatchObject({
      status: "skipped",
      reason: "diff-too-large",
      limitBytes: 4 * 1024 * 1024,
    });
    // The file itself is above the limit, but its diff is one hunk.
    expect(byPath.get("one-line.txt")).toMatchObject({ status: "reviewed" });
    expect(byPath.get("normal.ts")).toMatchObject({ status: "reviewed" });
  }, 120_000);
});
