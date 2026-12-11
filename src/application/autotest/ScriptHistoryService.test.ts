import { describe, expect, it } from "vitest"
import { DateTime, Effect, Exit, Layer } from "effect"
import { TeamMember } from "../../domain/TeamMember.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { MonitorRepository } from "../MonitorRepository.ts"
import { MonitorService } from "../MonitorService.ts"
import { PolicyService } from "../PolicyService.ts"
import { TeamMemberRepository } from "../TeamMemberRepository.ts"
import { ScriptVersionRepository } from "./ScriptHistoryRepository.ts"
import { ScriptHistoryService } from "./ScriptHistoryService.ts"

const base = Layer.mergeAll(TeamMemberRepository.layerInMemory, MonitorRepository.layerInMemory, ScriptVersionRepository.layerInMemory, Clock.layerFixed("2026-12-11T10:00:00Z"), IdGenerator.layerDeterministic)
const layer = ScriptHistoryService.layer.pipe(Layer.provideMerge(MonitorService.layer.pipe(Layer.provideMerge(PolicyService.layer.pipe(Layer.provideMerge(base))))))

const V1 = 'Go to https://shop.example.com\nExpect to see "Shop"'
const V2 = 'Go to https://shop.example.com\nExpect to see "Shop"\nClick "Sale"'

const run = <A, E>(program: Effect.Effect<A, E, ScriptHistoryService | MonitorService>) =>
  Effect.runPromiseExit(Effect.gen(function*() {
    const now = DateTime.makeUnsafe(0)
    yield* (yield* TeamMemberRepository).create(new TeamMember({ teamId: "t1", userId: "u1", role: "member", createdAt: now }))
    yield* (yield* TeamMemberRepository).create(new TeamMember({ teamId: "t1", userId: "v1", role: "viewer", createdAt: now }))
    return yield* program
  }).pipe(Effect.provide(layer)))

describe("ScriptHistoryService", () => {
  it("keeps every script version and undoes the latest change as a new version", async () => {
    const exit = await run(Effect.gen(function*() {
      const monitors = yield* MonitorService
      const history = yield* ScriptHistoryService
      const created = yield* monitors.create({ teamId: "t1", kind: "auto_test", name: "Shop", script: V1, intervalMinutes: 5 }, "u1")
      yield* monitors.update(created.id, { name: "Shop home" }, "u1")
      yield* monitors.update(created.id, { script: V2 }, "u1")
      const undone = yield* history.undo(created.id, "u1")
      const versions = yield* history.versions(created.id, "v1")
      const viewerUndo = yield* Effect.exit(history.undo(created.id, "v1"))
      return { undone, versions, viewerUndo }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(JSON.stringify(exit.cause))
    expect(exit.value.undone.script).toBe(V1)
    expect(exit.value.versions.map((v) => [v.version, v.note ?? null])).toEqual([[3, "Undo: back to version 1"], [2, null], [1, null]])
    expect(JSON.stringify(exit.value.viewerUndo)).toContain("NotAuthorized")
  })

  it("has nothing to undo for a script that never changed", async () => {
    const exit = await run(Effect.gen(function*() {
      const created = yield* (yield* MonitorService).create({ teamId: "t1", kind: "auto_test", name: "Shop", script: V1, intervalMinutes: 5 }, "u1")
      return yield* (yield* ScriptHistoryService).undo(created.id, "u1")
    }))
    expect(JSON.stringify(Exit.isFailure(exit) ? exit.cause : "")).toContain("no earlier version")
  })
})
