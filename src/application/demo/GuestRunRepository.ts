import { Context, DateTime, Effect, Layer, Option } from "effect"
import { claimProblem, GuestRun, markClaimed, withMonitor } from "../../domain/demo/GuestRun.ts"
import type { RepositoryError } from "../../domain/errors.ts"

// Server-side storage for guest auto test runs (the /demo playground). A run
// is looked up by its single-use claim token, never by its row id.

export interface ClaimGuestRunInput {
  readonly claimToken: string
  readonly visitorId: string
  readonly userId: string
  readonly now: DateTime.Utc
}

const millis = (value: DateTime.Utc): number => value.epochMilliseconds

export class GuestRunRepository extends Context.Service<GuestRunRepository, {
  readonly create: (run: GuestRun) => Effect.Effect<GuestRun, RepositoryError>
  readonly findByClaimToken: (claimToken: string) => Effect.Effect<Option.Option<GuestRun>, RepositoryError>
  /**
   * Claims a run atomically: it must be unclaimed, unexpired, and belong to
   * this visitor. None means it stopped being claimable (a race, or a replay).
   */
  readonly claim: (input: ClaimGuestRunInput) => Effect.Effect<Option.Option<GuestRun>, RepositoryError>
  /** Puts the monitor created from a run on it, after the claim succeeded. */
  readonly attachMonitor: (id: string, monitorId: string) => Effect.Effect<void, RepositoryError>
  /** Undoes a claim whose monitor could not be created, so the visitor can retry. */
  readonly release: (id: string) => Effect.Effect<void, RepositoryError>
  /** Deletes runs past their claim window. Returns how many went. */
  readonly deleteExpired: (now: DateTime.Utc) => Effect.Effect<number, RepositoryError>
}>()("ferrit/GuestRunRepository") {
  static readonly layerInMemory = Layer.effect(
    GuestRunRepository,
    Effect.sync(() => {
      const byId = new Map<string, GuestRun>()
      const byToken = (token: string): GuestRun | undefined =>
        Array.from(byId.values()).find((run) => run.claimToken === token)
      return GuestRunRepository.of({
        create: (run) =>
          Effect.sync(() => {
            byId.set(run.id, run)
            return run
          }),
        findByClaimToken: (token) => Effect.succeed(Option.fromNullishOr(byToken(token))),
        claim: (input) =>
          Effect.sync(() => {
            const run = byToken(input.claimToken)
            if (run === undefined || claimProblem(run, input) !== undefined) return Option.none()
            const claimed = markClaimed(run, { userId: input.userId, now: input.now })
            byId.set(claimed.id, claimed)
            return Option.some(claimed)
          }),
        attachMonitor: (id, monitorId) =>
          Effect.sync(() => {
            const run = byId.get(id)
            if (run !== undefined) byId.set(id, withMonitor(run, monitorId))
          }),
        release: (id) =>
          Effect.sync(() => {
            const run = byId.get(id)
            if (run !== undefined) {
              byId.set(id, new GuestRun({
                id: run.id,
                visitorId: run.visitorId,
                claimToken: run.claimToken,
                name: run.name,
                script: run.script,
                result: run.result,
                createdAt: run.createdAt,
                expiresAt: run.expiresAt,
              }))
            }
          }),
        deleteExpired: (now) =>
          Effect.sync(() => {
            let removed = 0
            for (const [id, run] of byId) {
              if (millis(run.expiresAt) <= millis(now)) {
                byId.delete(id)
                removed++
              }
            }
            return removed
          }),
      })
    }),
  )
}
