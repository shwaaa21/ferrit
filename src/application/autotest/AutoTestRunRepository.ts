import { Context, Effect, Layer, Option } from "effect"
import type { AutoTestResult } from "../../domain/autotest/AutoTestResult.ts"
import type { RepositoryError } from "../../domain/errors.ts"

// The step-by-step detail of an auto test check, kept beside its CheckResult (same
// id). Screenshots are stored separately and fetched one at a time.

/** A stored run: the result with screenshot names and lines only (the images are fetched by index), and whether it has a video. */
export interface StoredAutoTestRun {
  readonly checkId: string
  readonly monitorId: string
  readonly result: Omit<AutoTestResult, "screenshots" | "video"> & {
    readonly screenshots: ReadonlyArray<{ readonly name: string; readonly line: number }>
    readonly hasVideo?: boolean
  }
}

export class AutoTestRunRepository extends Context.Service<AutoTestRunRepository, {
  readonly save: (checkId: string, monitorId: string, result: AutoTestResult) => Effect.Effect<void, RepositoryError>
  readonly findByCheckId: (checkId: string) => Effect.Effect<Option.Option<StoredAutoTestRun>, RepositoryError>
  /** A screenshot's PNG by its position in `result.screenshots`. */
  readonly screenshot: (checkId: string, index: number) => Effect.Effect<Option.Option<Uint8Array>, RepositoryError>
  /** The run's WebM video, when it has one. */
  readonly video: (checkId: string) => Effect.Effect<Option.Option<Uint8Array>, RepositoryError>
}>()("ferrit/AutoTestRunRepository") {
  static readonly layerInMemory = Layer.effect(
    AutoTestRunRepository,
    Effect.sync(() => {
      const runs = new Map<string, { readonly stored: StoredAutoTestRun; readonly pngs: ReadonlyArray<Uint8Array>; readonly video?: Uint8Array }>()
      return AutoTestRunRepository.of({
        save: (checkId, monitorId, result) =>
          Effect.sync(() => {
            runs.set(checkId, { stored: toStored(checkId, monitorId, result), pngs: result.screenshots.map((s) => s.png), ...(result.video === undefined ? {} : { video: result.video }) })
          }),
        findByCheckId: (checkId) => Effect.succeed(Option.fromNullishOr(runs.get(checkId)?.stored)),
        screenshot: (checkId, index) => Effect.succeed(Option.fromNullishOr(runs.get(checkId)?.pngs[index])),
        video: (checkId) => Effect.succeed(Option.fromNullishOr(runs.get(checkId)?.video)),
      })
    }),
  )
}

/** The stored form of a result: everything but the image bytes. */
export const toStored = (checkId: string, monitorId: string, result: AutoTestResult): StoredAutoTestRun => {
  const { video, ...rest } = result
  return {
    checkId,
    monitorId,
    result: { ...rest, screenshots: result.screenshots.map(({ name, line }) => ({ name, line })), ...(video === undefined ? {} : { hasVideo: true }) },
  }
}
