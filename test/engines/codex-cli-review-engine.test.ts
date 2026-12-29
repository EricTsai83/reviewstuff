import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  buildCodexPrompt,
  make,
} from "../../src/engines/codex-cli-review-engine";
import {
  ReviewEngineAuthenticationError,
  ReviewEngineConfigurationError,
  ReviewEngineEmptyOutputError,
  ReviewEngineFailure,
  ReviewEngineInvalidOutputError,
  ReviewEngineTimeoutError,
} from "../../src/engines/review-engine";
import { reviewOutputJsonSchema } from "../../src/engines/review-output";
import {
  type CommandExecutionError,
  type CommandRequest,
  type CommandResult,
  CommandStartError,
  CommandTimeoutError,
  type Service as CommandRunnerService,
} from "../../src/platform/command-runner";
import * as ScratchDirectory from "../../src/platform/scratch-directory";
import { buildReviewRequestV2 } from "../../src/review/review-request";

const request = buildReviewRequestV2({
  repository: { scope: { kind: "uncommitted" } },
  config: { model: "default" },
  files: [{
    path: "src/cart.ts",
    source: "working-tree",
    patch: "@@ -0,0 +1 @@\n+total += item.price;\n",
  }],
});

const candidate = {
  file: "src/cart.ts",
  snippet: "total += item.price;",
  title: "Skip items without a price",
  body: "An item without a price adds NaN to the total.",
  severity: "important",
  category: "correctness",
  confidence: 0.8,
} as const;

const argumentAfter = (args: ReadonlyArray<string>, flag: string): string => {
  const value = args[args.indexOf(flag) + 1];
  if (value === undefined) {
    throw new Error(`Missing value for ${flag}`);
  }
  return value;
};

interface FakeRun {
  readonly login?: CommandResult;
  readonly lastMessage?: string;
  readonly result?: CommandResult;
  readonly error?: CommandExecutionError;
}

/**
 * Records the request and, like `codex exec`, writes the final message to the
 * file named by `--output-last-message`.
 */
const fakeRunner = (run: FakeRun) => {
  const calls: Array<{
    readonly request: CommandRequest;
    readonly cwdExisted: boolean;
    readonly schema: string;
  }> = [];
  const runner: CommandRunnerService = {
    run: (commandRequest) =>
      Effect.suspend(() => {
        const args = commandRequest.args ?? [];
        if (args[0] === "login") {
          expect(args).toEqual(["login", "status"]);
          expect(commandRequest.stdin).toBeUndefined();
          return Effect.succeed(run.login ?? {
            stdout: "",
            stderr: "Logged in using ChatGPT\n",
            exitCode: 0,
          });
        }
        calls.push({
          request: commandRequest,
          cwdExisted: existsSync(commandRequest.workingDirectory ?? ""),
          schema: readFileSync(argumentAfter(args, "--output-schema"), "utf8"),
        });
        if (run.error !== undefined) {
          return Effect.fail(run.error);
        }
        if (run.lastMessage !== undefined) {
          writeFileSync(argumentAfter(args, "--output-last-message"), run.lastMessage);
        }
        return Effect.succeed(
          run.result ?? { stdout: "", stderr: "", exitCode: 0 },
        );
      }),
  };
  return { runner, calls };
};

const review = (run: FakeRun, model = "default") => {
  const { runner, calls } = fakeRunner(run);
  const effect = ScratchDirectory.ScratchDirectory.pipe(
    Effect.flatMap((scratch) =>
      make(runner, scratch, model).review(request, {
        concurrency: 1,
        timeoutMilliseconds: 30_000,
        maxOutputTokens: 16_384,
      })
    ),
    Effect.provide(ScratchDirectory.layer),
    Effect.provide(BunServices.layer),
  );
  return { effect, calls };
};

describe("Codex CLI review engine", () => {
  test("runs codex exec as a model call in an empty scratch directory", async () => {
    const { effect, calls } = review({
      lastMessage: JSON.stringify({ findings: [candidate] }),
    });

    expect(await Effect.runPromise(effect)).toEqual([candidate]);

    const [call] = calls;
    if (call === undefined) {
      throw new Error("Expected one codex run");
    }
    const args = call.request.args ?? [];
    expect(call.request.program).toBe("codex");
    expect(args.slice(0, 1)).toEqual(["exec"]);
    expect(args).toContain("--ephemeral");
    expect(args).toContain("--ignore-user-config");
    expect(args).toContain("--ignore-rules");
    expect(argumentAfter(args, "--sandbox")).toBe("read-only");
    const disabled = args.filter((_, index) => args[index - 1] === "--disable");
    expect(disabled).toEqual([
      "shell_tool", "unified_exec", "apps", "plugins", "hooks",
      "view_image", "image_generation", "multi_agent_v2", "browser_use", "computer_use",
    ]);
    expect(args).toContain("--no-subagents");
    expect(args).toContain("--no-read-memories");
    expect(argumentAfter(args, "--web-search")).toBe("disabled");
    expect(argumentAfter(args, "-c")).toBe("project_doc_max_bytes=0");
    // The prompt comes from stdin, never from argv.
    expect(args.at(-1)).toBe("-");
    expect(args).not.toContain("--model");
    expect(JSON.stringify(args)).not.toContain("item.price");

    // The scratch directory is the working directory while codex runs and is
    // removed afterwards.
    expect(call.cwdExisted).toBe(true);
    expect(existsSync(call.request.workingDirectory ?? "")).toBe(false);
    expect(argumentAfter(args, "--output-schema").startsWith(
      call.request.workingDirectory ?? "",
    )).toBe(true);
    expect(JSON.parse(call.schema)).toEqual(reviewOutputJsonSchema);

    expect(args).toContain('forced_login_method="chatgpt"');
    expect(call.request.environment).toStrictEqual({
      CODEX_API_KEY: undefined,
      OPENAI_API_KEY: undefined,
    });
  });

  test.each([
    { stderr: "Logged in using an API key", exitCode: 0 },
    { stderr: "Not logged in", exitCode: 1 },
    { stderr: "Unknown login method", exitCode: 0 },
    { stderr: "Logged in using ChatGPT", exitCode: 1 },
  ])("stops before exec for login status %p", async (login) => {
    const { effect, calls } = review({ login: { ...login, stdout: "" } });

    expect(await effect.pipe(Effect.flip, Effect.runPromise)).toBeInstanceOf(
      ReviewEngineAuthenticationError,
    );
    expect(calls).toHaveLength(0);
  });

  test("sends exactly the instructions and the previewed request on stdin", async () => {
    const { effect, calls } = review({
      lastMessage: JSON.stringify({ findings: [] }),
    });
    await Effect.runPromise(effect);

    const stdin = calls[0]?.request.stdin ?? "";
    expect(stdin).toBe(buildCodexPrompt(request));
    expect(stdin.startsWith(request.systemInstructions)).toBe(true);
    expect(stdin).toContain(
      JSON.stringify({ prompt: request.prompt, context: request.context }),
    );
  });

  test("passes a selected model and omits the flag for the default", async () => {
    const { effect, calls } = review(
      { lastMessage: JSON.stringify({ findings: [] }) },
      "gpt-5.6",
    );
    await Effect.runPromise(effect);

    expect(argumentAfter(calls[0]?.request.args ?? [], "--model")).toBe("gpt-5.6");
  });

  test("maps a missing executable to a configuration error with next steps", async () => {
    const { effect } = review({
      error: new CommandStartError({ program: "codex", cause: new Error("ENOENT") }),
    });
    const error = await effect.pipe(Effect.flip, Effect.runPromise);

    expect(error).toBeInstanceOf(ReviewEngineConfigurationError);
    expect(JSON.stringify(error)).toContain("codex login");
  });

  test("asks for an update when Codex lacks a required option", async () => {
    const { effect } = review({
      result: { stdout: "", stderr: "Unknown feature flag: apps", exitCode: 1 },
    });
    expect(await effect.pipe(Effect.flip, Effect.runPromise)).toMatchObject({
      message: expect.stringContaining("Update Codex CLI"),
    });
  });

  test("maps a timeout to the engine timeout error", async () => {
    const { effect } = review({
      error: new CommandTimeoutError({ program: "codex", timeoutMilliseconds: 30_000 }),
    });

    expect(await effect.pipe(Effect.flip, Effect.runPromise)).toEqual(
      new ReviewEngineTimeoutError({ provider: "codex-cli", timeoutMilliseconds: 30_000 }),
    );
  });

  test("maps a login failure to an authentication error", async () => {
    const { effect } = review({
      result: { stdout: "", stderr: "Error: Not logged in. Run codex login.", exitCode: 1 },
    });

    expect(await effect.pipe(Effect.flip, Effect.runPromise)).toEqual(
      new ReviewEngineAuthenticationError({ provider: "codex-cli" }),
    );
  });

  test("reports the usage limit without retrying or echoing stderr", async () => {
    const { effect, calls } = review({
      result: {
        stdout: "",
        stderr: "You've hit your usage limit. private context",
        exitCode: 1,
      },
    });
    const error = await effect.pipe(Effect.flip, Effect.runPromise);

    expect(error).toMatchObject({
      message: "Codex reached its usage limit. Check your ChatGPT usage and retry when quota is available.",
    });
    expect(calls).toHaveLength(1);
  });

  test("keeps stderr out of the message of any other failure", async () => {
    const { effect } = review({
      result: { stdout: "", stderr: "secret-ish repository text", exitCode: 3 },
    });
    const error = await effect.pipe(Effect.flip, Effect.runPromise);

    expect(error).toBeInstanceOf(ReviewEngineFailure);
    if (!(error instanceof ReviewEngineFailure)) {
      throw new Error("Expected ReviewEngineFailure");
    }
    expect(error.message).toBe("The Codex CLI exited with code 3.");
  });

  test("rejects an empty or schema-invalid final message", async () => {
    const empty = await review({ lastMessage: "  \n" }).effect.pipe(
      Effect.flip,
      Effect.runPromise,
    );
    const invalid = await review({
      lastMessage: JSON.stringify({ findings: [{ ...candidate, line: 3 }] }),
    }).effect.pipe(Effect.flip, Effect.runPromise);

    expect(empty).toEqual(new ReviewEngineEmptyOutputError({ provider: "codex-cli" }));
    expect(invalid).toBeInstanceOf(ReviewEngineInvalidOutputError);
  });
});
