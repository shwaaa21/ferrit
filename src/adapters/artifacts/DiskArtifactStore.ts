import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { Effect, Layer, Option } from "effect"
import { ArtifactStore, isSafeKey } from "../../application/artifacts/ArtifactStore.ts"
import { RepositoryError } from "../../domain/errors.ts"

// Artefacts as files under one directory: for development and single-machine
// installs. The content type is kept in a sidecar file.

const CONTENT_TYPE_SUFFIX = ".content-type"

const fail = (operation: string) => (cause: unknown) => new RepositoryError({ cause, operation })

/** Every file under `dir`, recursively. */
const walk = async (dir: string): Promise<ReadonlyArray<string>> => {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(entries.map((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : Promise.resolve([join(dir, entry.name)]))))
  return nested.flat()
}

export const DiskArtifactStore = {
  layer: (directory: string) =>
    Layer.succeed(
      ArtifactStore,
      (() => {
        const root = resolve(directory)
        const pathOf = (key: string) => {
          if (!isSafeKey(key)) throw new Error(`Unsafe artefact key: ${key}`)
          return join(root, key)
        }
        return ArtifactStore.of({
          put: (key, artifact) =>
            Effect.tryPromise({
              try: async () => {
                const path = pathOf(key)
                await mkdir(dirname(path), { recursive: true })
                await writeFile(path, artifact.bytes)
                await writeFile(path + CONTENT_TYPE_SUFFIX, artifact.contentType)
              },
              catch: fail("ArtifactStore.put"),
            }),
          get: (key) =>
            Effect.tryPromise({
              try: async () => {
                const path = pathOf(key)
                try {
                  const [bytes, contentType] = await Promise.all([readFile(path), readFile(path + CONTENT_TYPE_SUFFIX, "utf8")])
                  return Option.some({ bytes: new Uint8Array(bytes), contentType })
                } catch (error) {
                  if ((error as NodeJS.ErrnoException).code === "ENOENT") return Option.none()
                  throw error
                }
              },
              catch: fail("ArtifactStore.get"),
            }),
          removeBefore: (cutoff) =>
            Effect.tryPromise({
              try: async () => {
                let removed = 0
                for (const file of await walk(root)) {
                  if (file.endsWith(CONTENT_TYPE_SUFFIX)) continue
                  const info = await stat(file).catch(() => undefined)
                  if (info !== undefined && info.mtimeMs < cutoff.epochMilliseconds) {
                    await rm(file, { force: true })
                    await rm(file + CONTENT_TYPE_SUFFIX, { force: true })
                    removed++
                  }
                }
                return removed
              },
              catch: fail("ArtifactStore.removeBefore"),
            }),
        })
      })(),
    ),
}
