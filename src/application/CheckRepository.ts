import { Context, DateTime, Effect, Layer } from "effect"
import type { CheckResult } from "../domain/CheckResult.ts"
import type { RepositoryError } from "../domain/errors.ts"

export class CheckRepository extends Context.Service<CheckRepository, {
  readonly insert: (result: CheckResult) => Effect.Effect<void, RepositoryError>
  readonly listRecent: (
    monitorId: string,
    limit: number,
  ) => Effect.Effect<ReadonlyArray<CheckResult>, RepositoryError>
  readonly purgeBefore: (cutoff: DateTime.Utc) => Effect.Effect<number, RepositoryError>
}>()("ferrit/CheckRepository") {
  static readonly layerInMemory = Layer.effect(
    CheckRepository,
    Effect.sync(() => {
      const store = new Map<string, CheckResult>()
      const byMonitor = (monitorId: string): Array<CheckResult> =>
        Array.from(store.values())
          .filter((r) => r.monitorId === monitorId)
          .sort(
            (a, b) =>
              DateTime.toDateUtc(b.checkedAt).getTime() - DateTime.toDateUtc(a.checkedAt).getTime(),
          )
      return CheckRepository.of({
        insert: (result) =>
          Effect.sync(() => {
            store.set(result.id, result)
          }),
        listRecent: (monitorId, limit) => Effect.succeed(byMonitor(monitorId).slice(0, limit)),
        purgeBefore: (cutoff) =>
          Effect.sync(() => {
            const cutoffMs = DateTime.toDateUtc(cutoff).getTime()
            let purged = 0
            for (const [id, result] of store) {
              if (DateTime.toDateUtc(result.checkedAt).getTime() < cutoffMs) {
                store.delete(id)
                purged += 1
              }
            }
            return purged
          }),
      })
    }),
  )
}
