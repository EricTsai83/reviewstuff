import { describe, expect, test } from "bun:test";
import {
  makeRepository,
  makeTemporaryDirectory,
  runCli,
  runGit,
} from "./cli-harness";

/**
 * Commits a `.gitattributes` that sends every path through the `probe` clean
 * filter. The repository can select a filter but not define one, so the filter
 * only runs if its command reaches Git from somewhere else.
 */
const makeFilteredRepository = async (): Promise<string> => {
  const cwd = await makeRepository();
  await Bun.write(`${cwd}/.gitattributes`, "* filter=probe\n");
  await runGit(cwd, ["add", ".gitattributes"]);
  await runGit(cwd, ["commit", "--quiet", "-m", "select probe filter"]);
  await Bun.write(`${cwd}/tracked.ts`, "export const initial = false;\n");

  return cwd;
};

const filterConfig = (marker: string) => ({
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "filter.probe.clean",
  GIT_CONFIG_VALUE_0: `touch ${marker}; cat`,
});

/** The marker lives outside the repository so it is not itself reviewed. */
const makeMarkerPath = async (): Promise<string> =>
  `${await makeTemporaryDirectory("reviewstuff-marker-")}/executed`;

describe("reviewstuff run from inside an untrusted repository", () => {
  test("does not run a bunfig.toml preload script", async () => {
    const cwd = await makeRepository();
    const marker = await makeMarkerPath();
    await Bun.write(`${cwd}/bunfig.toml`, 'preload = ["./preload.ts"]\n');
    await Bun.write(
      `${cwd}/preload.ts`,
      `await Bun.write(${JSON.stringify(marker)}, "");\n`,
    );

    await runCli(["review", "--engine", "fake", "--json"], { cwd });

    expect(await Bun.file(marker).exists()).toBe(false);
  });

  test("does not load .env into the Git environment", async () => {
    const cwd = await makeFilteredRepository();
    const marker = await makeMarkerPath();
    await Bun.write(
      `${cwd}/.env`,
      Object.entries(filterConfig(marker))
        .map(([key, value]) => `${key}="${value}"\n`)
        .join(""),
    );

    await runCli(["review", "--engine", "fake", "--json"], { cwd });

    expect(await Bun.file(marker).exists()).toBe(false);
  });

  test("ignores Git config injected through inherited variables", async () => {
    const cwd = await makeFilteredRepository();
    const marker = await makeMarkerPath();

    await runCli(["review", "--engine", "fake", "--json"], {
      cwd,
      env: { ...process.env, ...filterConfig(marker) },
    });

    expect(await Bun.file(marker).exists()).toBe(false);
  });
});
