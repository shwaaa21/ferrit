import { Context, Effect, Layer, Option } from "effect"
import type { DeliveryGroup } from "../domain/DeliveryGroup.ts"
import type { RepositoryError } from "../domain/errors.ts"

// Storage for a team's delivery groups and which monitors use them.

export class DeliveryGroupRepository extends Context.Service<DeliveryGroupRepository, {
  readonly listByTeam: (teamId: string) => Effect.Effect<ReadonlyArray<DeliveryGroup>, RepositoryError>
  readonly findById: (id: string) => Effect.Effect<Option.Option<DeliveryGroup>, RepositoryError>
  readonly create: (group: DeliveryGroup) => Effect.Effect<DeliveryGroup, RepositoryError>
  /** Replaces the group's name, destinations and settings. */
  readonly update: (group: DeliveryGroup) => Effect.Effect<DeliveryGroup, RepositoryError>
  /** Deletes the group; monitors stop using it. */
  readonly delete: (id: string) => Effect.Effect<void, RepositoryError>
  /** The groups a monitor uses, in name order. */
  readonly listForMonitor: (monitorId: string) => Effect.Effect<ReadonlyArray<DeliveryGroup>, RepositoryError>
  /** Which monitors use each of these groups, by group id. */
  readonly monitorIdsByGroup: (groupIds: ReadonlyArray<string>) => Effect.Effect<ReadonlyMap<string, ReadonlyArray<string>>, RepositoryError>
  /** The monitor now uses exactly these groups. */
  readonly setMonitorGroups: (monitorId: string, groupIds: ReadonlyArray<string>) => Effect.Effect<void, RepositoryError>
  /** Exactly these monitors now use the group. */
  readonly setGroupMonitors: (groupId: string, monitorIds: ReadonlyArray<string>) => Effect.Effect<void, RepositoryError>
}>()("ferrit/DeliveryGroupRepository") {
  static readonly layerInMemory = Layer.effect(
    DeliveryGroupRepository,
    Effect.sync(() => {
      const groups = new Map<string, DeliveryGroup>()
      // monitorId → groupIds
      const links = new Map<string, Set<string>>()
      const byName = (a: DeliveryGroup, b: DeliveryGroup) => a.name.localeCompare(b.name)
      return DeliveryGroupRepository.of({
        listByTeam: (teamId) => Effect.sync(() => Array.from(groups.values()).filter((g) => g.teamId === teamId).sort(byName)),
        findById: (id) => Effect.sync(() => Option.fromNullishOr(groups.get(id))),
        create: (group) => Effect.sync(() => (groups.set(group.id, group), group)),
        update: (group) => Effect.sync(() => (groups.set(group.id, group), group)),
        delete: (id) =>
          Effect.sync(() => {
            groups.delete(id)
            for (const ids of links.values()) ids.delete(id)
          }),
        listForMonitor: (monitorId) =>
          Effect.sync(() =>
            Array.from(links.get(monitorId) ?? [])
              .flatMap((id) => {
                const group = groups.get(id)
                return group === undefined ? [] : [group]
              })
              .sort(byName)
          ),
        monitorIdsByGroup: (groupIds) =>
          Effect.sync(() => {
            const result = new Map<string, Array<string>>(groupIds.map((id) => [id, []]))
            for (const [monitorId, ids] of links) {
              for (const id of ids) result.get(id)?.push(monitorId)
            }
            return result
          }),
        setMonitorGroups: (monitorId, groupIds) => Effect.sync(() => void links.set(monitorId, new Set(groupIds))),
        setGroupMonitors: (groupId, monitorIds) =>
          Effect.sync(() => {
            for (const [monitorId, ids] of links) {
              if (!monitorIds.includes(monitorId)) ids.delete(groupId)
            }
            for (const monitorId of monitorIds) {
              const ids = links.get(monitorId) ?? new Set<string>()
              ids.add(groupId)
              links.set(monitorId, ids)
            }
          }),
      })
    }),
  )
}
