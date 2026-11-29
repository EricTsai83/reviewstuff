import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Opt-in smoke against the real Codex CLI. It uses whatever `codex` is signed
 * in with: a ChatGPT plan after `codex login`, or CODEX_API_KEY.
 */
const liveSmokeEnabled = Bun.env.REVIEWSTUFF_LIVE_CODEX === "1";

const run = async (
  command: string,
  args: ReadonlyArray<string>,
  cwd: string,
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> => {
  const process = Bun.spawn([command, ...args], {
    cwd,
    env: Bun.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
    process.exited,
  ]);

  return { exitCode, stdout, stderr };
};

test.skipIf(!liveSmokeEnabled)(
  "opt-in: compiled CLI completes one review through the Codex CLI",
  async () => {
    const binary = `${import.meta.dir}/../../dist/reviewstuff`;
    if (!(await Bun.file(binary).exists())) {
      throw new Error("Run `bun run build` before enabling REVIEWSTUFF_LIVE_CODEX=1.");
    }

    const repository = await mkdtemp(join(tmpdir(), "reviewstuff-codex-live-"));
    try {
      expect((await run("git", ["init", "--quiet"], repository)).exitCode).toBe(0);
      await Bun.write(
        `${repository}/cart.ts`,
        [
          "export function total(items: Array<{ price?: number }>): number {",
          "  let sum = 0;",
          "  for (const item of items) {",
          "    sum += item.price!;",
          "  }",
          "  return sum;",
          "}",
          "",
        ].join("\n"),
      );

      const result = await run(
        binary,
        ["review", "--engine", "codex-cli", "--privacy", "cloud-allowed", "--json"],
        repository,
      );

      expect(result.exitCode, result.stderr).toBe(0);
      const report = JSON.parse(result.stdout) as {
        schemaVersion: number;
        privacy: { transport: string };
        findings: ReadonlyArray<{ file: string; startLine: number }>;
      };
      expect(report.schemaVersion).toBe(8);
      expect(report.privacy.transport).toBe("cloud");
      // Lines come from anchoring, so every reported finding points into the file.
      for (const finding of report.findings) {
        expect(finding.file).toBe("cart.ts");
        expect(finding.startLine).toBeGreaterThan(0);
      }
    } finally {
      await rm(repository, { recursive: true, force: true });
    }
  },
  300_000,
);
