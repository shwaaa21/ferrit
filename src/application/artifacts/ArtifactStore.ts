import { Context, Effect, Layer, Option, type DateTime } from "effect"
import type { RepositoryError } from "../../domain/errors.ts"

// Where run artefacts live (J5): screenshots and videos of auto test runs.
// Local disk in development, S3 in production; workers on any machine write
// to it and the API reads from it. Keys are paths such as
// `runs/<monitorId>/<checkId>/0.png`.

export interface Artifact {
  readonly bytes: Uint8Array
  readonly contentType: string
}

export class ArtifactStore extends Context.Service<ArtifactStore, {
  readonly put: (key: string, artifact: Artifact) => Effect.Effect<void, RepositoryError>
  readonly get: (key: string) => Effect.Effect<Option.Option<Artifact>, RepositoryError>
  /** Deletes artefacts stored before `cutoff`. Returns how many, when the store can tell. */
  readonly removeBefore: (cutoff: DateTime.Utc) => Effect.Effect<number, RepositoryError>
}>()("ferrit/ArtifactStore") {
  static readonly layerInMemory = Layer.effect(
    ArtifactStore,
    Effect.sync(() => {
      const store = new Map<string, Artifact & { readonly at: number }>()
      return ArtifactStore.of({
        put: (key, artifact) => Effect.sync(() => void store.set(key, { ...artifact, at: Date.now() })),
        get: (key) => Effect.sync(() => Option.map(Option.fromUndefinedOr(store.get(key)), ({ bytes, contentType }) => ({ bytes, contentType }))),
        removeBefore: (cutoff) =>
          Effect.sync(() => {
            let removed = 0
            for (const [key, value] of store) {
              if (value.at < cutoff.epochMilliseconds) {
                store.delete(key)
                removed++
              }
            }
            return removed
          }),
      })
    }),
  )
}

/** Keys are made by Ferrit, never from input; this keeps them safe as file paths and object names. */
export const isSafeKey = (key: string): boolean => /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(key) && !key.split("/").includes("..")
