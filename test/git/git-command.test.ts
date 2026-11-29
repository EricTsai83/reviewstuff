import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import {
  requireGitSuccess,
  resolveEmptyTreeObjectId,
} from "../../src/git/git-command";
import {
  GitCommandError,
  GitCommandOutputLimitError,
  GitCommandProcessError,
  GitCommandTimeoutError,
  GitExecutionError,
  GitInvalidOutputError,
} from "../../src/git/git-errors";
import {
  CommandOutputLimitError,
  CommandProcessError,
  CommandStartError,
  CommandTerminationError,
  CommandTimeoutError,
} from "../../src/platform/command-runner";
import { gitResult, makeGitRunnerFixture } from "./git-runner-fixture";

describe("Git command helpers", () => {
  test("resolves repository-format empty-tree object IDs", async () => {
    const fixture = makeGitRunnerFixture();
    const objectId = "a".repeat(64);
    fixture.expectGit(
      ["hash-object", "-t", "tree", "/dev/null"],
      gitResult(`${objectId}\n`),
    );

    expect(
      await resolveEmptyTreeObjectId(fixture.runner, "/repo").pipe(
        Effect.runPromise,
      ),
    ).toBe(objectId);
    fixture.verify();
  });

  test("maps non-zero Git exits to a classified command error", async () => {
    const fixture = makeGitRunnerFixture();
    fixture.expectGit(
      ["status"],
      gitResult("", 128, "fatal: permission denied"),
    );

    const error = await requireGitSuccess(
      fixture.runner,
      "read status",
      ["status"],
      { workingDirectory: "/repo" },
    ).pipe(Effect.flip, Effect.runPromise);

    expect(error).toBeInstanceOf(GitCommandError);
    if (!(error instanceof GitCommandError)) {
      throw new Error("Expected GitCommandError");
    }
    expect(error.failure).toBe("permission-denied");
    fixture.verify();
  });

  test("rejects invalid empty-tree metadata", async () => {
    const fixture = makeGitRunnerFixture();
    const stdout = "bad-id\n";
    fixture.expectGit(["hash-object", "-t", "tree", "/dev/null"], gitResult(stdout));

    const error = await resolveEmptyTreeObjectId(fixture.runner, "/repo").pipe(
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

  test.each([
    [
      new CommandStartError({ program: "git", cause: new Error("spawn") }),
      GitExecutionError,
    ],
    [
      new CommandTerminationError({
        program: "git",
        cause: new Error("kill"),
      }),
      GitExecutionError,
    ],
    [
      new CommandTimeoutError({
        program: "git",
        timeoutMilliseconds: 10_000,
      }),
      GitCommandTimeoutError,
    ],
    [
      new CommandOutputLimitError({
        program: "git",
        maxOutputBytes: 10,
        observedOutputBytes: 11,
      }),
      GitCommandOutputLimitError,
    ],
    [
      new CommandProcessError({
        program: "git",
        phase: "stdout",
        cause: new Error("stream"),
      }),
      GitCommandProcessError,
    ],
  ])("maps typed runner failure %# without losing the operation", async (
    runnerError,
    ExpectedError,
  ) => {
    const fixture = makeGitRunnerFixture();
    fixture.expectGit(["status"], runnerError);

    const error = await requireGitSuccess(
      fixture.runner,
      "read status",
      ["status"],
    ).pipe(Effect.flip, Effect.runPromise);

    expect(error).toBeInstanceOf(ExpectedError);
    expect(error.operation).toBe("read status");
    expect("cause" in error ? error.cause : undefined).toBe(runnerError);
    fixture.verify();
  });
});
