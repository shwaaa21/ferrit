import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer, Option } from "effect"
import { CheckResult } from "../../domain/CheckResult.ts"
import { ArtifactStore } from "../artifacts/ArtifactStore.ts"
import { CheckRepository } from "../CheckRepository.ts"
import { Clock } from "../Clock.ts"
import { BrowserJobQueue } from "./BrowserJobQueue.ts"
import { RetentionService } from "./RetentionService.ts"
import { GuestRunRepository } from "../demo/GuestRunRepository.ts"
import { newGuestRun } from "../../domain/demo/GuestRun.ts"

const base = Layer.mergeAll(CheckRepository.layerInMemory, GuestRunRepository.layerInMemory, BrowserJobQueue.layerInMemory, ArtifactStore.layerInMemory, Clock.layerFixed("2026-12-11T10:00:00Z"))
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

  it("deletes guest runs past their claim window, keeping live ones", async () => {
    const result = await Effect.runPromise(Effect.gen(function*() {
      const runs = yield* GuestRunRepository
      for (const [id, expires] of [["expired", DateTime.makeUnsafe(Date.UTC(2026, 11, 11, 9))], ["live", DateTime.makeUnsafe(Date.UTC(2026, 11, 11, 10, 20))]] as const) {
        yield* runs.create(newGuestRun({
          id,
          visitorId: "v",
          claimToken: `token-${id}`,
          script: "Go to https://shop.example.com",
          result: { status: "passed", durationMs: 1, summary: "Passed", steps: [] },
          createdAt: DateTime.subtract(expires, { minutes: 30 }),
          expiresAt: expires,
        }))
      }
      const counts = yield* (yield* RetentionService).purge
      return { counts, expired: yield* runs.findByClaimToken("token-expired"), live: yield* runs.findByClaimToken("token-live") }
    }).pipe(Effect.provide(layer)))
    expect(result.counts.guestRuns).toBe(1)
    expect(Option.isNone(result.expired)).toBe(true)
    expect(Option.isSome(result.live)).toBe(true)
  })
})
