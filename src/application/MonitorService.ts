import { DeliveryGroupRepository } from "./DeliveryGroupRepository.ts"
import { Context, Effect, Layer } from "effect"
import { Monitor, monitorKind, type MonitorKind } from "../domain/Monitor.ts"
import { computeNextCheckAt, makeMonitor } from "../domain/Monitor.ts"
import type { AutoTestSettings } from "../domain/autotest/AutoTestSettings.ts"
import type { NotAuthorized, RepositoryError } from "../domain/errors.ts"
import { NotFound, QuotaExceeded, ValidationError } from "../domain/errors.ts"
import { PolicyService } from "./PolicyService.ts"
import { ScriptVersionRepository } from "./autotest/ScriptHistoryRepository.ts"
import type { ScriptAuthor } from "../domain/autotest/ScriptHistory.ts"
import { Clock } from "./Clock.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"

export interface CreateMonitorInput {
  readonly teamId: string
  /** Default `http`. */
  readonly kind?: MonitorKind | undefined
  readonly name: string
  /** HTTP monitors only; an auto test's URL comes from its script. */
  readonly url?: string | undefined
  readonly script?: string | undefined
  readonly autoTestSettings?: AutoTestSettings | undefined
  readonly intervalMinutes: number
  readonly timeoutMs?: number | undefined
  readonly expectedStatus?: string | undefined
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly paused?: boolean | undefined
}

export interface UpdateMonitorPatch {
  readonly name?: string | undefined
  readonly url?: string | undefined
  readonly script?: string | undefined
  readonly autoTestSettings?: AutoTestSettings | undefined
  readonly intervalMinutes?: number | undefined
  readonly timeoutMs?: number | undefined
  readonly expectedStatus?: string | undefined
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly paused?: boolean | undefined
  /**
   * Who a script change is recorded as, and why. Not from requests: set by
   * Ferrit when an AI fix is applied or a change is undone. Default: the actor.
   */
  readonly scriptVersion?: { readonly author: ScriptAuthor; readonly note?: string } | undefined
}

export const MAX_MONITORS_PER_TEAM = 50

/** Per-action timeout for auto tests when none is given; HTTP monitors default to 10s per request. */
export const DEFAULT_AUTO_TEST_ACTION_TIMEOUT_MS = 15_000

export class MonitorService extends Context.Service<MonitorService, {
  readonly create: (
    input: CreateMonitorInput,
    actorUserId: string,
  ) => Effect.Effect<Monitor, ValidationError | NotAuthorized | QuotaExceeded | RepositoryError>
  readonly getById: (
    id: string,
    actorUserId: string,
  ) => Effect.Effect<Monitor, NotFound | NotAuthorized | RepositoryError>
  readonly list: (
    teamId: string,
    actorUserId: string,
  ) => Effect.Effect<ReadonlyArray<Monitor>, NotAuthorized | RepositoryError>
  readonly remove: (
    id: string,
    actorUserId: string,
  ) => Effect.Effect<void, NotFound | NotAuthorized | RepositoryError>
  readonly update: (
    id: string,
    patch: UpdateMonitorPatch,
    actorUserId: string,
  ) => Effect.Effect<Monitor, ValidationError | NotFound | NotAuthorized | RepositoryError>
}>()("ferrit/MonitorService") {
  static readonly layer = Layer.effect(
    MonitorService,
    Effect.gen(function*() {
      const monitors = yield* MonitorRepository
      const policy = yield* PolicyService
      const clock = yield* Clock
      const ids = yield* IdGenerator
      // Optional: every script version is kept when a history store is present (docs/auto-tests.md §6.4a).
      const versions = yield* Effect.serviceOption(ScriptVersionRepository)
      const deliveryGroups = yield* Effect.serviceOption(DeliveryGroupRepository)

      const create = Effect.fn("MonitorService.create")(function*(
        input: CreateMonitorInput,
        actorUserId: string,
      ) {
        yield* policy.require(input.teamId, actorUserId, "write")
        const current = yield* monitors.countByTeamId(input.teamId)
        if (current >= MAX_MONITORS_PER_TEAM) {
          return yield* new QuotaExceeded({ limit: MAX_MONITORS_PER_TEAM, current })
        }
        const now = yield* clock.now
        const id = yield* ids.generate
        const monitor = yield* makeMonitor({
          id,
          teamId: input.teamId,
          createdByUserId: actorUserId,
          kind: input.kind,
          name: input.name,
          url: input.url ?? "",
          script: input.script,
          autoTestSettings: input.autoTestSettings,
          intervalMinutes: input.intervalMinutes,
          timeoutMs: input.timeoutMs ?? (input.kind === "auto_test" ? DEFAULT_AUTO_TEST_ACTION_TIMEOUT_MS : 10000),
          expectedStatus: input.expectedStatus,
          headers: input.headers,
          paused: input.paused ?? false,
          createdAt: now,
          updatedAt: now,
        })
        yield* monitors.create(monitor)
        // A new monitor alerts the team's groups marked "Add to new monitors".
        if (deliveryGroups._tag === "Some") {
          const defaults = (yield* deliveryGroups.value.listByTeam(input.teamId)).filter((g) => g.addToNewMonitors)
          if (defaults.length > 0) yield* deliveryGroups.value.setMonitorGroups(monitor.id, defaults.map((g) => g.id))
        }
        if (versions._tag === "Some" && monitor.script !== undefined) {
          yield* versions.value.append(monitor.id, monitor.script, { kind: "user", userId: actorUserId }, now)
        }
        return monitor
      })

      const getById = Effect.fn("MonitorService.getById")(function*(
        id: string,
        actorUserId: string,
      ) {
        const opt = yield* monitors.findById(id)
        if (opt._tag === "None" || opt.value.deletedAt !== undefined) {
          return yield* new NotFound({ resource: "monitor", id })
        }
        const monitor = opt.value
        yield* policy.require(monitor.teamId, actorUserId, "read")
        return monitor
      })

      const list = Effect.fn("MonitorService.list")(function*(
        teamId: string,
        actorUserId: string,
      ) {
        yield* policy.require(teamId, actorUserId, "read")
        return yield* monitors.listByTeamId(teamId)
      })

      const remove = Effect.fn("MonitorService.remove")(function*(
        id: string,
        actorUserId: string,
      ) {
        const opt = yield* monitors.findById(id)
        if (opt._tag === "None" || opt.value.deletedAt !== undefined) {
          return yield* new NotFound({ resource: "monitor", id })
        }
        const monitor = opt.value
        yield* policy.require(monitor.teamId, actorUserId, "admin")
        yield* monitors.softDelete(id)
      })

      const update = Effect.fn("MonitorService.update")(function*(
        id: string,
        patch: UpdateMonitorPatch,
        actorUserId: string,
      ) {
        const opt = yield* monitors.findById(id)
        if (opt._tag === "None" || opt.value.deletedAt !== undefined) {
          return yield* new NotFound({ resource: "monitor", id })
        }
        const existing = opt.value
        yield* policy.require(existing.teamId, actorUserId, "write")
        const now = yield* clock.now
        const merged = {
          id: existing.id,
          teamId: existing.teamId,
          createdByUserId: existing.createdByUserId,
          kind: monitorKind(existing),
          name: patch.name ?? existing.name,
          url: patch.url ?? existing.url,
          script: patch.script ?? existing.script,
          autoTestSettings: patch.autoTestSettings ?? existing.autoTestSettings,
          intervalMinutes: patch.intervalMinutes ?? existing.intervalMinutes,
          timeoutMs: patch.timeoutMs ?? existing.timeoutMs,
          expectedStatus: patch.expectedStatus ?? existing.expectedStatus,
          headers: patch.headers ?? existing.headers,
          paused: patch.paused ?? existing.paused,
          createdAt: existing.createdAt,
          updatedAt: now,
          ...(existing.lastCheckAt !== undefined ? { lastCheckAt: existing.lastCheckAt } : {}),
          ...(existing.lastStatus !== undefined ? { lastStatus: existing.lastStatus } : {}),
        }
        // Validate merged fields (name/url/interval/timeout/headers rules).
        const validated = yield* makeMonitor(merged)
        const urlChanged = patch.url !== undefined && patch.url !== existing.url
        const intervalChanged = patch.intervalMinutes !== undefined &&
          patch.intervalMinutes !== existing.intervalMinutes
        const headersChanged = patch.headers !== undefined
        const scriptChanged = patch.script !== undefined && patch.script !== existing.script
        const nextCheckAt = urlChanged || intervalChanged || headersChanged || scriptChanged
          ? computeNextCheckAt(now, validated.intervalMinutes)
          : existing.nextCheckAt
        const updated = new Monitor({
          ...validated,
          ...(existing.lastCheckAt !== undefined ? { lastCheckAt: existing.lastCheckAt } : {}),
          ...(existing.lastStatus !== undefined ? { lastStatus: existing.lastStatus } : {}),
          nextCheckAt,
          createdAt: existing.createdAt,
          updatedAt: now,
        })
        yield* monitors.update(updated)
        if (versions._tag === "Some" && scriptChanged && updated.script !== undefined) {
          yield* versions.value.append(
            id,
            updated.script,
            patch.scriptVersion?.author ?? { kind: "user", userId: actorUserId },
            now,
            ...(patch.scriptVersion?.note === undefined ? [] : [patch.scriptVersion.note]),
          )
        }
        return updated
      })

      return MonitorService.of({ create, getById, list, remove, update })
    }),
  )
}
