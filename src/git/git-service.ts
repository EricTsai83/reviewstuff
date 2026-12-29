import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { RepositoryContext } from "../domain/repository";
import type { ReviewScope, ReviewScopeSelection } from "../domain/scope";
import * as CommandRunner from "../platform/command-runner";
import {
  findUnmergedPaths,
  parseNulSeparatedChanges,
  parseNulSeparatedPaths,
  type GitChange,
} from "./git-change-parser";
import {
  executeGit,
  gitDiffTimeoutMilliseconds,
  parseGitObjectId,
  gitMetadataMaxOutputBytes,
  gitObjectMetadataMaxOutputBytes,
  requireGitSuccess,
  resolveEmptyTreeObjectId,
} from "./git-command";
import {
  collectDiffPatches,
  type GitDiff,
} from "./git-diff";
import {
  GitBaseRefNotFoundError,
  GitInvalidOutputError,
  GitMergeBaseUnavailableError,
  GitNotRepositoryError,
  GitRepositoryPathNotFoundError,
  GitUnmergedPathsError,
  GitWorkingTreeUnavailableError,
  makeGitCommandError,
  type GitError,
} from "./git-errors";

export type {
  GitBinaryFile,
  GitDiff,
  GitFile,
  GitTextFile,
} from "./git-diff";
export type { GitDiffHunk } from "./unified-diff-parser";
export {
  GitBaseRefNotFoundError,
  GitChangedFileUnavailableError,
  GitCommandError,
  type GitCommandFailure,
  GitCommandOutputLimitError,
  GitCommandProcessError,
  GitCommandTimeoutError,
  type GitError,
  GitExecutionError,
  GitInvalidOutputError,
  GitMergeBaseUnavailableError,
  GitNotRepositoryError,
  GitRepositoryPathNotFoundError,
  type GitProcessPhase,
  GitUnmergedPathsError,
  GitWorkingTreeUnavailableError,
} from "./git-errors";

/** Pin one baseline for both policy and patches. An unborn branch has none. */
export interface ReviewRange {
  readonly scope: ReviewScope;
  readonly baseline: string | undefined;
}

export class GitService extends Context.Service<
  GitService,
  {
    /**
     * Validates a candidate path and returns the canonical working-tree root.
     */
    readonly resolveRepository: (
      candidatePath?: string,
    ) => Effect.Effect<RepositoryContext, GitError>;
    /**
     * Resolves a requested scope. A branch scope pins its merge base and
     * `HEAD` to object ids so the reviewed range can be reproduced.
     */
    readonly resolveScope: (
      repository: RepositoryContext,
      selection: ReviewScopeSelection,
    ) => Effect.Effect<ReviewRange, GitError>;
    /**
     * Collects normalized metadata for every selected file and complete text
     * hunks when the file is not binary.
     */
    readonly readDiff: (
      repository: RepositoryContext,
      range: ReviewRange,
    ) => Effect.Effect<GitDiff, GitError>;
  }
>()("reviewstuff/GitService") {}

const diffSourceCollectionConcurrency = 2;
const trackedChangeListingArguments = [
  "--find-copies-harder",
  "--ignore-submodules=untracked",
  "--name-status",
  "-z",
  "--diff-filter=ACDMRTUX",
  "--",
] as const;

const inRepository = (
  candidatePath: string | undefined,
  args: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  candidatePath === undefined ? args : ["-C", candidatePath, ...args];

const ensureReviewableWorkingTree = Effect.fn(
  "GitService.ensureReviewableWorkingTree",
)(function* (
  runner: CommandRunner.Service,
  candidatePath: string | undefined,
) {
  const operation = "detect git repository";

  // The raw result distinguishes an absent repository from other failures and
  // from repositories, such as bare repositories, that have no working tree.
  const workingTreeDetection = yield* executeGit(
    runner,
    operation,
    inRepository(candidatePath, ["rev-parse", "--is-inside-work-tree"]),
    { maxOutputBytes: gitMetadataMaxOutputBytes },
  );

  if (workingTreeDetection.exitCode !== 0) {
    const normalizedStderr = workingTreeDetection.stderr.toLowerCase();
    if (
      candidatePath !== undefined &&
      normalizedStderr.includes("cannot change to") &&
      normalizedStderr.includes("no such file or directory")
    ) {
      return yield* new GitRepositoryPathNotFoundError({
        path: candidatePath,
      });
    }

    if (
      !normalizedStderr.includes("not a git repository")
    ) {
      return yield* makeGitCommandError(operation, workingTreeDetection);
    }

    return yield* new GitNotRepositoryError({
      exitCode: workingTreeDetection.exitCode,
      stdoutLength: workingTreeDetection.stdout.length,
      stderrLength: workingTreeDetection.stderr.length,
    });
  }

  const workingTreeStatus = workingTreeDetection.stdout.trim();
  if (workingTreeStatus === "false") {
    return yield* new GitWorkingTreeUnavailableError({
      stdoutLength: workingTreeDetection.stdout.length,
      stderrLength: workingTreeDetection.stderr.length,
    });
  }
  if (workingTreeStatus !== "true") {
    return yield* new GitInvalidOutputError({
      operation,
      outputBytes: Buffer.byteLength(workingTreeDetection.stdout),
    });
  }
});

const resolveRepositoryRoot = (
  runner: CommandRunner.Service,
  candidatePath: string | undefined,
): Effect.Effect<string, GitError> =>
  requireGitSuccess(
    runner,
    "resolve repository root",
    inRepository(candidatePath, ["rev-parse", "--show-toplevel"]),
    { strictUtf8Stdout: true },
  ).pipe(
    Effect.flatMap((output) => {
      // Only the terminating newline is removed: a repository path may itself
      // legitimately end with a carriage return.
      const root = output.replace(/\n$/, "");

      return root.startsWith("/")
        ? Effect.succeed(root)
        : Effect.fail(
          new GitInvalidOutputError({
            operation: "resolve repository root",
            outputBytes: Buffer.byteLength(output),
          }),
        );
    }),
  );

const resolveRepository = Effect.fn("GitService.resolveRepository")(
  function* (
    runner: CommandRunner.Service,
    candidatePath: string | undefined,
  ): Effect.fn.Return<RepositoryContext, GitError> {
    yield* ensureReviewableWorkingTree(runner, candidatePath);
    const root = yield* resolveRepositoryRoot(runner, candidatePath);

    return { root };
  },
);

type TrackedChangeMode = "staged" | "unstaged";

/**
 * Invariant: one path contributes at most one change to a single scope
 * collection, so it is collected, reported and counted exactly once.
 *
 * An unmerged listing can repeat a path, for example as `U` and `M` in the
 * same unstaged listing, so `U` wins to keep conflict detection reliable.
 * Otherwise the first change listed for a path wins.
 */
const dedupeChangesByPath = (
  changes: ReadonlyArray<GitChange>,
): ReadonlyArray<GitChange> => {
  const keptByPath = new Map<string, GitChange>();

  for (const change of changes) {
    const kept = keptByPath.get(change.path);
    if (kept === undefined || (kept.status !== "U" && change.status === "U")) {
      keptByPath.set(change.path, change);
    }
  }

  return [...keptByPath.values()];
};

const listTrackedChanges = (
  runner: CommandRunner.Service,
  repositoryRoot: string,
  mode: TrackedChangeMode,
): Effect.Effect<ReadonlyArray<GitChange>, GitError> => {
  const operation = mode === "staged"
    ? "list staged files"
    : "list unstaged files";
  const modeArguments = mode === "staged" ? ["--cached"] : [];

  return requireGitSuccess(
    runner,
    operation,
    [
      "diff",
      ...modeArguments,
      ...trackedChangeListingArguments,
    ],
    {
      workingDirectory: repositoryRoot,
      strictUtf8Stdout: true,
      timeoutMilliseconds: gitDiffTimeoutMilliseconds,
    },
  ).pipe(
    Effect.flatMap((output) =>
      parseNulSeparatedChanges(output, operation).pipe(
        Effect.map(dedupeChangesByPath),
      )
    ),
  );
};

const listWorkingTreeChanges = (
  runner: CommandRunner.Service,
  repositoryRoot: string,
  reviewBase: string,
): Effect.Effect<ReadonlyArray<GitChange>, GitError> => {
  const operation = "list working-tree files";

  return requireGitSuccess(
    runner,
    operation,
    [
      "diff",
      reviewBase,
      ...trackedChangeListingArguments,
    ],
    {
      workingDirectory: repositoryRoot,
      strictUtf8Stdout: true,
      timeoutMilliseconds: gitDiffTimeoutMilliseconds,
    },
  ).pipe(
    Effect.flatMap((output) =>
      parseNulSeparatedChanges(output, operation).pipe(
        Effect.map(dedupeChangesByPath),
      )
    ),
  );
};

const listUntrackedFiles = (
  runner: CommandRunner.Service,
  repositoryRoot: string,
): Effect.Effect<ReadonlyArray<string>, GitError> => {
  const operation = "list untracked files";

  return requireGitSuccess(
    runner,
    operation,
    ["ls-files", "--others", "--exclude-standard", "-z", "--"],
    {
      workingDirectory: repositoryRoot,
      strictUtf8Stdout: true,
      // Listing untracked files walks the whole working tree, so it needs the
      // same larger budget as the whole-tree diff scans.
      timeoutMilliseconds: gitDiffTimeoutMilliseconds,
    },
  ).pipe(
    Effect.flatMap((output) =>
      parseNulSeparatedPaths(output, operation).pipe(
        // Git reports an untracked directory it cannot look inside, such as an
        // embedded repository, as a single trailing-slash entry. It is not a
        // file, so neither `diff --no-index` nor `hash-object` can read it.
        Effect.map((paths) => paths.filter((path) => !path.endsWith("/"))),
      )
    ),
  );
};

const ensureNoUnmergedChanges = (
  changes: ReadonlyArray<GitChange>,
): Effect.Effect<void, GitUnmergedPathsError> => {
  const conflictingPaths = findUnmergedPaths(changes);

  return conflictingPaths.length === 0
    ? Effect.void
    : Effect.fail(new GitUnmergedPathsError({ paths: conflictingPaths }));
};

const listChangedPaths = (
  runner: CommandRunner.Service,
  workingDirectory: string,
  revisions: ReadonlyArray<string>,
) => {
  const operation = "list changed paths";
  return requireGitSuccess(
    runner, operation,
    ["diff", "--ignore-submodules=untracked", "--no-renames", "--name-only", "-z", ...revisions, "--"],
    { workingDirectory, strictUtf8Stdout: true, timeoutMilliseconds: gitDiffTimeoutMilliseconds },
  ).pipe(Effect.flatMap((output) => parseNulSeparatedPaths(output, operation)));
};

// The working copy can hide a committed change even when the net diff is empty.
// Compare final paths to HEAD so staged edits that were undone on disk do not count.
const findOverlaidPaths = Effect.fn("GitService.findOverlaidPaths")(function* (
  runner: CommandRunner.Service,
  root: string,
  scope: ReviewScope,
  untracked: ReadonlyArray<string>,
): Effect.fn.Return<ReadonlyArray<string>, GitError> {
  if (scope.kind !== "branch" || scope.mergeBase === scope.head) return [];

  const local = yield* listChangedPaths(runner, root, [scope.head]);
  if (local.length === 0 && untracked.length === 0) return [];

  const committed = yield* listChangedPaths(runner, root, [scope.mergeBase, scope.head]);
  const changed = new Set([...untracked, ...local]);
  return committed.filter((path) => changed.has(path));
});

const collectWorkingTreeDiff = Effect.fn(
  "GitService.collectWorkingTreeDiff",
)(function* (
  runner: CommandRunner.Service,
  repositoryRoot: string,
  stagedChanges: ReadonlyArray<GitChange>,
  range: ReviewRange,
): Effect.fn.Return<GitDiff, GitError> {
  const unstagedChanges = yield* listTrackedChanges(
    runner,
    repositoryRoot,
    "unstaged",
  );
  const trackedChanges = [...stagedChanges, ...unstagedChanges];
  // Conflicts are checked before any further Git work is started.
  yield* ensureNoUnmergedChanges(trackedChanges);

  const reviewBase = range.baseline ?? (yield* resolveEmptyTreeObjectId(runner, repositoryRoot));
  const untrackedFiles = yield* listUntrackedFiles(runner, repositoryRoot);
  const overlaidPaths = yield* findOverlaidPaths(
    runner, repositoryRoot, range.scope, untrackedFiles,
  );
  const workingTreeChanges = yield* listWorkingTreeChanges(
    runner,
    repositoryRoot,
    reviewBase,
  );
  // `git rm --cached <path>` leaves the path both tracked as a deletion and
  // present on disk as untracked, so the tracked change is kept and the
  // untracked duplicate is dropped.
  const trackedPaths = new Set(
    workingTreeChanges.map((change) => change.path),
  );
  const untrackedPatchTargets = untrackedFiles
    .filter((path) => !trackedPaths.has(path))
    .map((path) => ({
      path,
      pathspecs: [path],
      status: "A" as const,
    }));
  const [trackedDiff, untrackedDiff] = yield* Effect.all(
    [
      collectDiffPatches({
        runner,
        targets: workingTreeChanges,
        source: "working-tree",
        repositoryRoot,
        diffBase: reviewBase,
      }),
      collectDiffPatches({
        runner,
        targets: untrackedPatchTargets,
        source: "untracked",
        repositoryRoot,
      }),
    ],
    { concurrency: diffSourceCollectionConcurrency },
  );

  return {
    files: [...trackedDiff.files, ...untrackedDiff.files],
    ...(overlaidPaths.length > 0 && { overlaidPaths }),
  };
});

const verifyCommit = (
  runner: CommandRunner.Service,
  repositoryRoot: string,
  operation: string,
  revision: string,
): Effect.Effect<string | undefined, GitError> =>
  executeGit(
    runner,
    operation,
    ["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`],
    {
      maxOutputBytes: gitObjectMetadataMaxOutputBytes,
      workingDirectory: repositoryRoot,
    },
  ).pipe(
    Effect.flatMap((result): Effect.Effect<string | undefined, GitError> => {
      if (result.exitCode === 1) {
        return Effect.succeed(undefined);
      }
      if (result.exitCode !== 0) {
        return Effect.fail(makeGitCommandError(operation, result));
      }
      const objectId = parseGitObjectId(result.stdout);
      return objectId === undefined
        ? Effect.fail(
          new GitInvalidOutputError({
            operation,
            outputBytes: Buffer.byteLength(result.stdout),
          }),
        )
        : Effect.succeed(objectId);
    }),
  );

/** Read a regular file from the old side of the review, without checking it out. */
export const readBaselineFile = Effect.fn("GitService.readBaselineFile")(function* (
  runner: CommandRunner.Service,
  repository: RepositoryContext,
  commit: string,
  path: string,
) {
  const workingDirectory = repository.root;
  const operation = "read baseline file";
  const entry = yield* requireGitSuccess(
    runner, operation, ["ls-tree", "-z", commit, "--", path], { workingDirectory },
  );
  if (entry === "") return undefined;

  const id = /^100(?:644|755) blob ([0-9a-f]+)\t/u.exec(entry)?.[1];
  if (id === undefined || parseGitObjectId(id) === undefined) {
    return yield* new GitInvalidOutputError({ operation, outputBytes: Buffer.byteLength(entry) });
  }
  return yield* requireGitSuccess(
    runner, operation, ["cat-file", "blob", id], { workingDirectory, strictUtf8Stdout: true },
  );
});

const resolveScope = Effect.fn("GitService.resolveScope")(function* (
  runner: CommandRunner.Service,
  repository: RepositoryContext,
  selection: ReviewScopeSelection,
): Effect.fn.Return<ReviewRange, GitError> {
  if (selection.kind === "uncommitted") {
    const baseline = yield* verifyCommit(runner, repository.root, "resolve HEAD", "HEAD");
    return { scope: selection, baseline };
  }

  const repositoryRoot = repository.root;
  const ref = selection.baseRef;
  // `--end-of-options` already keeps a leading dash from becoming an option;
  // refusing it outright keeps the error message about the ref.
  const base = ref.startsWith("-")
    ? undefined
    : yield* verifyCommit(runner, repositoryRoot, "resolve review base ref", ref);
  if (base === undefined) {
    return yield* new GitBaseRefNotFoundError({ ref });
  }

  const head = yield* verifyCommit(runner, repositoryRoot, "resolve HEAD", "HEAD");
  if (head === undefined) {
    return yield* new GitMergeBaseUnavailableError({ ref, reason: "no-head-commit" });
  }

  const operation = "resolve merge base";
  const result = yield* executeGit(runner, operation, ["merge-base", base, head], {
    maxOutputBytes: gitObjectMetadataMaxOutputBytes,
    workingDirectory: repositoryRoot,
  });
  if (result.exitCode === 1) {
    return yield* new GitMergeBaseUnavailableError({
      ref,
      reason: "no-common-ancestor",
    });
  }
  if (result.exitCode !== 0) {
    return yield* makeGitCommandError(operation, result);
  }
  const mergeBase = parseGitObjectId(result.stdout);
  if (mergeBase === undefined) {
    return yield* new GitInvalidOutputError({
      operation,
      outputBytes: Buffer.byteLength(result.stdout),
    });
  }

  return {
    scope: { kind: "branch", baseRef: ref, mergeBase, head },
    baseline: mergeBase,
  };
});

const readDiff = Effect.fn("GitService.readDiff")(function* (
  runner: CommandRunner.Service,
  repository: RepositoryContext,
  range: ReviewRange,
): Effect.fn.Return<GitDiff, GitError> {
  const repositoryRoot = repository.root;
  // Staged changes are listed only to detect unresolved conflicts.
  const stagedChanges = yield* listTrackedChanges(
    runner,
    repositoryRoot,
    "staged",
  );

  return yield* collectWorkingTreeDiff(
    runner,
    repositoryRoot,
    stagedChanges,
    range,
  );
});

export const make = Effect.gen(function* () {
  const runner = yield* CommandRunner.CommandRunner;

  return GitService.of({
    resolveRepository: (candidatePath) =>
      resolveRepository(runner, candidatePath),
    resolveScope: (repository, selection) =>
      resolveScope(runner, repository, selection),
    readDiff: (repository, range) => readDiff(runner, repository, range),
  });
});

export const layer: Layer.Layer<
  GitService,
  never,
  CommandRunner.CommandRunner
> = Layer.effect(GitService, make);
