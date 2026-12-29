import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CliError, Command } from "effect/cli";
import packageJson from "../package.json";
import { reviewCommand } from "./commands/review";
import * as ConfigService from "./config/config-service";
import * as ReviewEngineRegistry from "./engines/review-engine-registry";
import * as GitService from "./git/git-service";
import * as CommandRunner from "./platform/command-runner";
import * as ScratchDirectory from "./platform/scratch-directory";

const PlatformLive = Layer.mergeAll(
  CommandRunner.layer,
  ScratchDirectory.layer,
).pipe(Layer.provideMerge(BunServices.layer));

const AppLive = Layer.mergeAll(
  GitService.layer,
  Layer.effect(
    ConfigService.ConfigService,
    Effect.map(CommandRunner.CommandRunner, (runner) =>
      ConfigService.make((repository, baseline, path) =>
        GitService.readBaselineFile(runner, repository, baseline, path)
      )
    ),
  ),
  ReviewEngineRegistry.layer,
).pipe(Layer.provideMerge(PlatformLive));

const rootCommand = Command.make("reviewstuff").pipe(
  Command.withDescription("Review Git changes with an AI engine."),
  Command.withSubcommands([reviewCommand]),
);

Command.run(rootCommand, { version: packageJson.version }).pipe(
  // The parser has already printed the problem. A usage error must not share
  // exit code 1 with gated findings, or CI would read a typo as "findings".
  Effect.catchIf(CliError.isCliError, (error) =>
    Effect.sync(() => {
      process.exitCode =
        error._tag === "ShowHelp" && error.errors.length === 0 ? 0 : 2;
    })),
  Effect.scoped,
  Effect.provide(AppLive),
  BunRuntime.runMain,
);
