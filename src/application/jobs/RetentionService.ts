import { Context, DateTime, Effect, Layer } from "effect"
import type { RepositoryError } from "../../domain/errors.ts"
import { ArtifactStore } from "../artifacts/ArtifactStore.ts"
import { CheckRepository } from "../CheckRepository.ts"
import { Clock } from "../Clock.ts"
import { BrowserJobQueue } from "./BrowserJobQueue.ts"
import { GuestRunRepository } from "../demo/GuestRunRepository.ts"

// What Ferrit keeps, and for how long (docs/spec.md: 30 days of checks). Run
// hourly by the workers; safe to run on several at once. In S3 the bucket's
// lifecycle rule removes old artefacts instead.

export const CHECK_RETENTION_DAYS = 30
export const JOB_RETENTION_DAYS = 7

export interface PurgeCounts {
  readonly checks: number
  readonly artifacts: number
  readonly jobs: number
  /** /demo guest runs past their 30-minute claim window. */
  readonly guestRuns: number
}

export class RetentionService extends Context.Service<RetentionService, {
  readonly purge: Effect.Effect<PurgeCounts, RepositoryError>
}>()("ferrit/RetentionService") {
  static readonly layer = Layer.effect(
    RetentionService,
    Effect.gen(function*() {
      const checks = yield* CheckRepository
      const clock = yield* Clock
      const queue = yield* Effect.serviceOption(BrowserJobQueue)
      const artifacts = yield* Effect.serviceOption(ArtifactStore)
      const guestRuns = yield* Effect.serviceOption(GuestRunRepository)
      return RetentionService.of({
        purge: Effect.gen(function*() {
          const now = yield* clock.now
          const checkCutoff = DateTime.subtract(now, { days: CHECK_RETENTION_DAYS })
          // A check's run details and screenshot rows go with it (cascade).
          const purgedChecks = yield* checks.purgeBefore(checkCutoff)
          const purgedArtifacts = artifacts._tag === "Some" ? yield* artifacts.value.removeBefore(checkCutoff) : 0
          const purgedJobs = queue._tag === "Some" ? yield* queue.value.purgeFinished(DateTime.subtract(now, { days: JOB_RETENTION_DAYS })) : 0
          const purgedGuestRuns = guestRuns._tag === "Some" ? yield* guestRuns.value.deleteExpired(now) : 0
          return { checks: purgedChecks, artifacts: purgedArtifacts, jobs: purgedJobs, guestRuns: purgedGuestRuns }
        }),
      })
    }),
  )
}
