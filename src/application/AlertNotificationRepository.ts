import { Context, DateTime, Effect, Layer, Option } from "effect"
import type { AlertNotification } from "../domain/AlertNotification.ts"
import type { RepositoryError } from "../domain/errors.ts"

export class AlertNotificationRepository extends Context.Service<AlertNotificationRepository, {
  readonly create: (notification: AlertNotification) => Effect.Effect<void, RepositoryError>
  readonly listByMonitorId: (
    monitorId: string,
    limit: number,
  ) => Effect.Effect<ReadonlyArray<AlertNotification>, RepositoryError>
  readonly findLastDownSent: (
    monitorId: string,
  ) => Effect.Effect<Option.Option<AlertNotification>, RepositoryError>
}>()("ferrit/AlertNotificationRepository") {
  static readonly layerInMemory = Layer.effect(
    AlertNotificationRepository,
    Effect.sync(() => {
      const store = new Map<string, AlertNotification>()
      const byMonitor = (monitorId: string): Array<AlertNotification> =>
        Array.from(store.values())
          .filter((n) => n.monitorId === monitorId)
          .sort(
            (a, b) =>
              DateTime.toDateUtc(b.sentAt).getTime() - DateTime.toDateUtc(a.sentAt).getTime(),
          )
      return AlertNotificationRepository.of({
        create: (notification) =>
          Effect.sync(() => {
            store.set(notification.id, notification)
          }),
        listByMonitorId: (monitorId, limit) =>
          Effect.succeed(byMonitor(monitorId).slice(0, limit)),
        findLastDownSent: (monitorId) => {
          const found = byMonitor(monitorId).find(
            (n) => n.kind === "down" && n.status === "sent",
          ) ?? null
          return Effect.succeed(found === null ? Option.none() : Option.some(found))
        },
      })
    }),
  )
}