import { Context, Effect, Layer } from "effect"
import type { AlertChannel } from "../domain/AlertChannel.ts"
import type { RepositoryError } from "../domain/errors.ts"

export class AlertChannelRepository extends Context.Service<AlertChannelRepository, {
  readonly listByMonitorId: (
    monitorId: string,
  ) => Effect.Effect<ReadonlyArray<AlertChannel>, RepositoryError>
  readonly replaceAll: (
    monitorId: string,
    channels: ReadonlyArray<AlertChannel>,
  ) => Effect.Effect<ReadonlyArray<AlertChannel>, RepositoryError>
}>()("ferrit/AlertChannelRepository") {
  static readonly layerInMemory = Layer.effect(
    AlertChannelRepository,
    Effect.sync(() => {
      const store = new Map<string, AlertChannel>()
      return AlertChannelRepository.of({
        listByMonitorId: (monitorId) =>
          Effect.succeed(
            Array.from(store.values()).filter((c) => c.monitorId === monitorId),
          ),
        replaceAll: (monitorId, channels) =>
          Effect.sync(() => {
            for (const [id, channel] of store) {
              if (channel.monitorId === monitorId) {
                store.delete(id)
              }
            }
            for (const channel of channels) {
              store.set(channel.id, channel)
            }
            return channels
          }),
      })
    }),
  )
}