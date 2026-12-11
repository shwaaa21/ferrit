import { Context, Effect, Layer, Option } from "effect"
import type { ScriptVersion } from "../../domain/autotest/ScriptHistory.ts"
import { NotFound, ValidationError, type NotAuthorized, type QuotaExceeded, type RepositoryError } from "../../domain/errors.ts"
import type { Monitor } from "../../domain/Monitor.ts"
import { MonitorRepository } from "../MonitorRepository.ts"
import { MonitorService } from "../MonitorService.ts"
import { PolicyService } from "../PolicyService.ts"
import { ScriptVersionRepository } from "./ScriptHistoryRepository.ts"

// An auto test's script history and Undo (docs/auto-tests.md §6.4a). Undo
// restores the version before the latest as a new version, so it can itself be
// undone, and nothing is ever lost.

export class ScriptHistoryService extends Context.Service<ScriptHistoryService, {
  /** Newest first. */
  readonly versions: (monitorId: string, actorUserId: string, limit?: number) => Effect.Effect<ReadonlyArray<ScriptVersion>, NotFound | NotAuthorized | RepositoryError>
  readonly undo: (monitorId: string, actorUserId: string) => Effect.Effect<Monitor, NotFound | NotAuthorized | ValidationError | QuotaExceeded | RepositoryError>
}>()("ferrit/ScriptHistoryService") {
  static readonly layer = Layer.effect(
    ScriptHistoryService,
    Effect.gen(function*() {
      const monitors = yield* MonitorRepository
      const monitorService = yield* MonitorService
      const versions = yield* ScriptVersionRepository
      const policy = yield* PolicyService

      const find = (monitorId: string) =>
        monitors.findById(monitorId).pipe(Effect.flatMap((found) =>
          Option.isNone(found) || found.value.deletedAt !== undefined ? Effect.fail(new NotFound({ resource: "monitor", id: monitorId })) : Effect.succeed(found.value)
        ))

      return ScriptHistoryService.of({
        versions: Effect.fn("ScriptHistoryService.versions")(function*(monitorId: string, actorUserId: string, limit = 20) {
          const monitor = yield* find(monitorId)
          yield* policy.require(monitor.teamId, actorUserId, "read")
          return yield* versions.list(monitorId, Math.min(Math.max(limit, 1), 50))
        }),
        undo: Effect.fn("ScriptHistoryService.undo")(function*(monitorId: string, actorUserId: string) {
          const monitor = yield* find(monitorId)
          yield* policy.require(monitor.teamId, actorUserId, "write")
          const [, previous] = yield* versions.list(monitorId, 2)
          if (previous === undefined) return yield* new ValidationError({ message: "There's no earlier version to go back to." })
          return yield* monitorService.update(monitorId, {
            script: previous.script,
            scriptVersion: { author: { kind: "user", userId: actorUserId }, note: `Undo: back to version ${previous.version}` },
          }, actorUserId)
        }),
      })
    }),
  )
}
