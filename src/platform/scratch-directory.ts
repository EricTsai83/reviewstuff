import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

export class ScratchDirectoryError extends Data.TaggedError(
  "ScratchDirectoryError",
)<{
  readonly operation: "create" | "write" | "read";
  readonly cause: unknown;
}> {}

/** A private, empty directory that exists only while `use` runs. */
export interface ScratchDirectoryHandle {
  readonly path: string;
  /** Absolute path of a direct child; names never contain a separator. */
  readonly file: (name: string) => string;
  readonly writeFile: (
    name: string,
    contents: string,
  ) => Effect.Effect<void, ScratchDirectoryError>;
  /** Reads a child file, refusing one larger than `maxBytes`. */
  readonly readFile: (
    name: string,
    maxBytes: number,
  ) => Effect.Effect<string, ScratchDirectoryError>;
}

export class ScratchDirectory extends Context.Service<
  ScratchDirectory,
  {
    /** Creates the directory, runs `f`, then removes it however `f` ends. */
    readonly use: <A, E, R>(
      f: (directory: ScratchDirectoryHandle) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | ScratchDirectoryError, R>;
  }
>()("reviewstuff/ScratchDirectory") {}

export type Service = ScratchDirectory["Service"];

export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  return ScratchDirectory.of({
    use: (f) =>
      Effect.scoped(
        Effect.gen(function* () {
          const root = yield* fileSystem
            .makeTempDirectoryScoped({ prefix: "reviewstuff-" })
            .pipe(
              Effect.mapError((cause) =>
                new ScratchDirectoryError({ operation: "create", cause })
              ),
            );
          const file = (name: string) => {
            if (name.length === 0 || name.includes("/") || name.includes("\\")) {
              throw new Error(`Invalid scratch file name: ${name}`);
            }
            return path.join(root, name);
          };

          return yield* f({
            path: root,
            file,
            writeFile: (name, contents) =>
              fileSystem.writeFileString(file(name), contents).pipe(
                Effect.mapError((cause) =>
                  new ScratchDirectoryError({ operation: "write", cause })
                ),
              ),
            readFile: (name, maxBytes) =>
              Effect.gen(function* () {
                const info = yield* fileSystem.stat(file(name));
                if (info.size > BigInt(maxBytes)) {
                  return yield* Effect.fail(
                    new Error(`Scratch file exceeds ${maxBytes} bytes`),
                  );
                }
                return yield* fileSystem.readFileString(file(name));
              }).pipe(
                Effect.mapError((cause) =>
                  new ScratchDirectoryError({ operation: "read", cause })
                ),
              ),
          });
        }),
      ),
  });
});

export const layer: Layer.Layer<
  ScratchDirectory,
  never,
  FileSystem.FileSystem | Path.Path
> = Layer.effect(ScratchDirectory, make);
