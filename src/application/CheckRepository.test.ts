import { describe, expect, it } from "vitest"
import { DateTime, Effect } from "effect"
import { CheckResult } from "../domain/CheckResult.ts"
import { CheckRepository } from "./CheckRepository.ts"

const TestLayer = CheckRepository.layerInMemory

const at = (iso: string) => DateTime.makeUnsafe(new Date(iso))

const sample = (id: string, monitorId: string, checkedAtIso: string) =>
  new CheckResult({
    id,
    monitorId,
    checkedAt: at(checkedAtIso),
    success: true,
    statusCode: 200,
    latencyMs: 100,
  })

describe("CheckRepository (InMemory)", () => {
  it("inserts and lists recent results newest-first with limit", async () => {
    const list = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* CheckRepository
        yield* repo.insert(sample("c-1", "mon-1", "2026-02-01T00:01:00Z"))
        yield* repo.insert(sample("c-2", "mon-1", "2026-02-01T00:02:00Z"))
        yield* repo.insert(sample("c-3", "mon-1", "2026-02-01T00:03:00Z"))
        yield* repo.insert(sample("c-9", "mon-2", "2026-02-01T00:04:00Z"))
        return yield* repo.listRecent("mon-1", 2)
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(list.map((r) => r.id)).toEqual(["c-3", "c-2"])
  })

  it("purges results older than the cutoff and reports the count", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* CheckRepository
        yield* repo.insert(sample("old-1", "mon-1", "2025-12-01T00:00:00Z"))
        yield* repo.insert(sample("new-1", "mon-1", "2026-02-01T00:00:00Z"))
        const purged = yield* repo.purgeBefore(at("2026-01-02T00:00:00Z"))
        const remaining = yield* repo.listRecent("mon-1", 10)
        return { purged, remaining }
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result.purged).toBe(1)
    expect(result.remaining.map((r) => r.id)).toEqual(["new-1"])
  })
})
