import { Context, Effect, Layer, Option } from "effect"
import { DeliveryGroup, emailDestinations, validateGroupName } from "../domain/DeliveryGroup.ts"
import { Conflict, NotFound, ValidationError, type NotAuthorized, type RepositoryError } from "../domain/errors.ts"
import { Clock } from "./Clock.ts"
import { DeliveryGroupRepository } from "./DeliveryGroupRepository.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"
import { PolicyService } from "./PolicyService.ts"

// A team's delivery groups: owners and admins manage them (Settings →
// Delivery groups); anyone who can edit a monitor chooses which groups it
// alerts. Both sides edit the same links.

export interface CreateGroupInput {
  readonly teamId: string
  readonly name: string
  readonly emails: ReadonlyArray<string>
  readonly addToNewMonitors: boolean
}

export interface UpdateGroupInput {
  readonly name?: string | undefined
  readonly emails?: ReadonlyArray<string> | undefined
  readonly addToNewMonitors?: boolean | undefined
}

export interface DeliveryGroupView {
  readonly group: DeliveryGroup
  /** The monitors that alert this group. */
  readonly monitorIds: ReadonlyArray<string>
}

type GroupErrors = NotFound | NotAuthorized | RepositoryError

export class DeliveryGroupService extends Context.Service<DeliveryGroupService, {
  readonly list: (teamId: string, actor: string) => Effect.Effect<ReadonlyArray<DeliveryGroupView>, NotAuthorized | RepositoryError>
  readonly create: (input: CreateGroupInput, actor: string) => Effect.Effect<DeliveryGroup, ValidationError | Conflict | NotAuthorized | RepositoryError>
  readonly update: (groupId: string, input: UpdateGroupInput, actor: string) => Effect.Effect<DeliveryGroup, ValidationError | Conflict | GroupErrors>
  readonly delete: (groupId: string, actor: string) => Effect.Effect<void, GroupErrors>
  /** Exactly these monitors (all in the group's team) now alert the group. */
  readonly setGroupMonitors: (groupId: string, monitorIds: ReadonlyArray<string>, actor: string) => Effect.Effect<void, ValidationError | GroupErrors>
  readonly monitorGroups: (monitorId: string, actor: string) => Effect.Effect<ReadonlyArray<DeliveryGroup>, GroupErrors>
  /** The monitor now alerts exactly these groups (all in its team). */
  readonly setMonitorGroups: (monitorId: string, groupIds: ReadonlyArray<string>, actor: string) => Effect.Effect<ReadonlyArray<DeliveryGroup>, ValidationError | GroupErrors>
}>()("ferrit/DeliveryGroupService") {
  static readonly layer = Layer.effect(
    DeliveryGroupService,
    Effect.gen(function*() {
      const repo = yield* DeliveryGroupRepository
      const monitors = yield* MonitorRepository
      const policy = yield* PolicyService
      const clock = yield* Clock
      const ids = yield* IdGenerator

      const findGroup = Effect.fn("DeliveryGroupService.findGroup")(function*(groupId: string) {
        const found = yield* repo.findById(groupId)
        if (Option.isNone(found)) return yield* new NotFound({ resource: "delivery_group", id: groupId })
        return found.value
      })

      const findMonitor = Effect.fn("DeliveryGroupService.findMonitor")(function*(monitorId: string) {
        const found = yield* monitors.findById(monitorId)
        if (Option.isNone(found) || found.value.deletedAt !== undefined) return yield* new NotFound({ resource: "monitor", id: monitorId })
        return found.value
      })

      const requireUniqueName = Effect.fn("DeliveryGroupService.requireUniqueName")(function*(teamId: string, name: string, except?: string) {
        const taken = (yield* repo.listByTeam(teamId)).some((g) => g.id !== except && g.name.toLowerCase() === name.toLowerCase())
        if (taken) return yield* new Conflict({ message: `There's already a group called "${name}".` })
      })

      const list = Effect.fn("DeliveryGroupService.list")(function*(teamId: string, actor: string) {
        yield* policy.require(teamId, actor, "read")
        const groups = yield* repo.listByTeam(teamId)
        const usedBy = yield* repo.monitorIdsByGroup(groups.map((g) => g.id))
        return groups.map((group) => ({ group, monitorIds: usedBy.get(group.id) ?? [] }))
      })

      const create = Effect.fn("DeliveryGroupService.create")(function*(input: CreateGroupInput, actor: string) {
        yield* policy.require(input.teamId, actor, "admin")
        const name = yield* validateGroupName(input.name)
        const destinations = yield* emailDestinations(input.emails)
        yield* requireUniqueName(input.teamId, name)
        const now = yield* clock.now
        return yield* repo.create(new DeliveryGroup({
          id: yield* ids.generate,
          teamId: input.teamId,
          name,
          destinations,
          addToNewMonitors: input.addToNewMonitors,
          createdAt: now,
          updatedAt: now,
        }))
      })

      const update = Effect.fn("DeliveryGroupService.update")(function*(groupId: string, input: UpdateGroupInput, actor: string) {
        const group = yield* findGroup(groupId)
        yield* policy.require(group.teamId, actor, "admin")
        const name = input.name === undefined ? group.name : yield* validateGroupName(input.name)
        if (name !== group.name) yield* requireUniqueName(group.teamId, name, group.id)
        const destinations = input.emails === undefined ? group.destinations : yield* emailDestinations(input.emails)
        return yield* repo.update(new DeliveryGroup({
          ...group,
          name,
          destinations,
          addToNewMonitors: input.addToNewMonitors ?? group.addToNewMonitors,
          updatedAt: yield* clock.now,
        }))
      })

      const remove = Effect.fn("DeliveryGroupService.delete")(function*(groupId: string, actor: string) {
        const group = yield* findGroup(groupId)
        yield* policy.require(group.teamId, actor, "admin")
        yield* repo.delete(group.id)
      })

      const setGroupMonitors = Effect.fn("DeliveryGroupService.setGroupMonitors")(
        function*(groupId: string, monitorIds: ReadonlyArray<string>, actor: string) {
          const group = yield* findGroup(groupId)
          yield* policy.require(group.teamId, actor, "admin")
          const unique = [...new Set(monitorIds)]
          for (const monitorId of unique) {
            const found = yield* monitors.findById(monitorId)
            if (Option.isNone(found) || found.value.deletedAt !== undefined || found.value.teamId !== group.teamId) {
              return yield* new ValidationError({ field: "monitorIds", message: "Every monitor must be one of this team's." })
            }
          }
          yield* repo.setGroupMonitors(group.id, unique)
        },
      )

      const monitorGroups = Effect.fn("DeliveryGroupService.monitorGroups")(function*(monitorId: string, actor: string) {
        const monitor = yield* findMonitor(monitorId)
        yield* policy.require(monitor.teamId, actor, "read")
        return yield* repo.listForMonitor(monitor.id)
      })

      const setMonitorGroups = Effect.fn("DeliveryGroupService.setMonitorGroups")(
        function*(monitorId: string, groupIds: ReadonlyArray<string>, actor: string) {
          const monitor = yield* findMonitor(monitorId)
          yield* policy.require(monitor.teamId, actor, "write")
          const teamGroups = new Set((yield* repo.listByTeam(monitor.teamId)).map((g) => g.id))
          const unique = [...new Set(groupIds)]
          if (unique.some((id) => !teamGroups.has(id))) {
            return yield* new ValidationError({ field: "groupIds", message: "Every delivery group must be one of this team's." })
          }
          yield* repo.setMonitorGroups(monitor.id, unique)
          return yield* repo.listForMonitor(monitor.id)
        },
      )

      return DeliveryGroupService.of({ list, create, update, delete: remove, setGroupMonitors, monitorGroups, setMonitorGroups })
    }),
  )
}
