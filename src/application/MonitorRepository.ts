import { Context, DateTime, Effect, Layer, Option } from "effect"
import { Monitor } from "../domain/Monitor.ts"
import { NotFound, RepositoryError } from "../domain/errors.ts"

export class MonitorRepository extends Context.Service<MonitorRepository, {
  readonly create: (monitor: Monitor) => Effect.Effect<Monitor, RepositoryError>
  readonly findById: (id: string) => Effect.Effect<Option.Option<Monitor>, RepositoryError>
  readonly listByTeamId: (teamId: string) => Effect.Effect<ReadonlyArray<Monitor>, RepositoryError>
  readonly countByTeamId: (teamId: string) => Effect.Effect<number, RepositoryError>
  readonly update: (monitor: Monitor) => Effect.Effect<Monitor, RepositoryError>
  readonly softDelete: (id: string) => Effect.Effect<void, RepositoryError | NotFound>
  readonly listDue: (now: DateTime.Utc) => Effect.Effect<ReadonlyArray<Monitor>, RepositoryError>
}>()("ferrit/MonitorRepository") {
  static readonly layerInMemory = Layer.effect(
    MonitorRepository,
    Effect.sync(() => {
      const store = new Map<string, Monitor>()
      const visible = (m: Monitor): boolean => m.deletedAt === undefined
      return MonitorRepository.of({
        create: (monitor) =>
          Effect.sync(() => {
            store.set(monitor.id, monitor)
            return monitor
          }),
        findById: (id) => {
          const v = store.get(id) ?? null
          return Effect.succeed(v === null ? Option.none() : Option.some(v))
        },
        listByTeamId: (teamId) =>
          Effect.succeed(
            Array.from(store.values()).filter((m) => m.teamId === teamId && visible(m)),
          ),
        countByTeamId: (teamId) =>
          Effect.succeed(
            Array.from(store.values()).filter((m) => m.teamId === teamId && visible(m)).length,
          ),
        update: (monitor) =>
          Effect.sync(() => {
            store.set(monitor.id, monitor)
            return monitor
          }),
        listDue: (now) =>
          Effect.succeed(
            Array.from(store.values()).filter(
              (m) =>
                visible(m) &&
                !m.paused &&
                DateTime.toDateUtc(m.nextCheckAt).getTime() <= DateTime.toDateUtc(now).getTime(),
            ),
          ),
        softDelete: (id) =>
          Effect.gen(function*() {
            const existing = store.get(id) ?? null
            if (existing === null || existing.deletedAt !== undefined) {
              return yield* new NotFound({ resource: "monitor", id })
            }
            const now = DateTime.nowUnsafe()
            const deleted = new Monitor({
              id: existing.id,
              teamId: existing.teamId,
              createdByUserId: existing.createdByUserId,
              name: existing.name,
              url: existing.url,
              intervalMinutes: existing.intervalMinutes,
              timeoutMs: existing.timeoutMs,
              ...(existing.expectedStatus !== undefined
                ? { expectedStatus: existing.expectedStatus }
                : {}),
              ...(existing.headers !== undefined ? { headers: { ...existing.headers } } : {}),
              paused: existing.paused,
              ...(existing.lastCheckAt !== undefined ? { lastCheckAt: existing.lastCheckAt } : {}),
              ...(existing.lastStatus !== undefined ? { lastStatus: existing.lastStatus } : {}),
              nextCheckAt: existing.nextCheckAt,
              deletedAt: now,
              createdAt: existing.createdAt,
              updatedAt: now,
            })
            store.set(id, deleted)
          }),
      })
    }),
  )
}
