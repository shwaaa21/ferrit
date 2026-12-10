import { Context, Effect, Layer, Option } from "effect"
import type { JourneyResult } from "../../domain/journey/JourneyResult.ts"
import type { RepositoryError } from "../../domain/errors.ts"

// The step-by-step detail of a journey check, kept beside its CheckResult (same
// id). Screenshots are stored separately and fetched one at a time.

/** A stored run: the result with screenshot names and lines only (the images are fetched by index). */
export interface StoredJourneyRun {
  readonly checkId: string
  readonly monitorId: string
  readonly result: Omit<JourneyResult, "screenshots"> & {
    readonly screenshots: ReadonlyArray<{ readonly name: string; readonly line: number }>
  }
}

export class JourneyRunRepository extends Context.Service<JourneyRunRepository, {
  readonly save: (checkId: string, monitorId: string, result: JourneyResult) => Effect.Effect<void, RepositoryError>
  readonly findByCheckId: (checkId: string) => Effect.Effect<Option.Option<StoredJourneyRun>, RepositoryError>
  /** A screenshot's PNG by its position in `result.screenshots`. */
  readonly screenshot: (checkId: string, index: number) => Effect.Effect<Option.Option<Uint8Array>, RepositoryError>
}>()("ferrit/JourneyRunRepository") {
  static readonly layerInMemory = Layer.effect(
    JourneyRunRepository,
    Effect.sync(() => {
      const runs = new Map<string, { readonly stored: StoredJourneyRun; readonly pngs: ReadonlyArray<Uint8Array> }>()
      return JourneyRunRepository.of({
        save: (checkId, monitorId, result) =>
          Effect.sync(() => {
            runs.set(checkId, { stored: toStored(checkId, monitorId, result), pngs: result.screenshots.map((s) => s.png) })
          }),
        findByCheckId: (checkId) => Effect.succeed(Option.fromNullishOr(runs.get(checkId)?.stored)),
        screenshot: (checkId, index) => Effect.succeed(Option.fromNullishOr(runs.get(checkId)?.pngs[index])),
      })
    }),
  )
}

/** The stored form of a result: everything but the image bytes. */
export const toStored = (checkId: string, monitorId: string, result: JourneyResult): StoredJourneyRun => ({
  checkId,
  monitorId,
  result: { ...result, screenshots: result.screenshots.map(({ name, line }) => ({ name, line })) },
})
