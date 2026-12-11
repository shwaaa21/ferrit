import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer, Option } from "effect"
import { CheckResult } from "../../domain/CheckResult.ts"
import { ArtifactStore } from "../artifacts/ArtifactStore.ts"
import { CheckRepository } from "../CheckRepository.ts"
import { Clock } from "../Clock.ts"
import { BrowserJobQueue } from "./BrowserJobQueue.ts"
import { RetentionService } from "./RetentionService.ts"

const base = Layer.mergeAll(CheckRepository.layerInMemory, BrowserJobQueue.layerInMemory, ArtifactStore.layerInMemory, Clock.layerFixed("2026-12-11T10:00:00Z"))
const layer = RetentionService.layer.pipe(Layer.provideMerge(base))
const day = (d: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, d, 10))

describe("RetentionService", () => {
  it("removes checks older than 30 days and finished jobs older than 7, keeping the rest", async () => {
    const result = await Effect.runPromise(Effect.gen(function*() {
      const checks = yield* CheckRepository
      yield* checks.insert(new CheckResult({ id: "old", monitorId: "m1", checkedAt: DateTime.makeUnsafe(Date.UTC(2026, 10, 1)), success: true, latencyMs: 1 }))
      yield* checks.insert(new CheckResult({ id: "new", monitorId: "m1", checkedAt: day(10), success: true, latencyMs: 1 }))
      const queue = yield* BrowserJobQueue
      for (const [id, monitorId, finished] of [["j-old", "m1", 1], ["j-new", "m2", 10]] as const) {
        yield* queue.enqueue({ id, kind: "auto_test_run", teamId: "t1", monitorId, priority: 0 }, day(finished))
        yield* queue.claim("w", day(finished), { max: 1, leaseMs: 1000, perTeam: 9 })
        yield* queue.complete(id, "w", day(finished), "c")
      }
      const counts = yield* (yield* RetentionService).purge
      return { counts, left: (yield* checks.listRecent("m1", 10)).map((c) => c.id), oldJob: yield* queue.get("j-old"), newJob: yield* queue.get("j-new") }
    }).pipe(Effect.provide(layer)))
    expect(result.counts).toMatchObject({ checks: 1, jobs: 1 })
    expect(result.left).toEqual(["new"])
    expect(Option.isNone(result.oldJob)).toBe(true)
    expect(Option.isSome(result.newJob)).toBe(true)
  })
})
