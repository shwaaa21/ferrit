import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { ResourceMonitor, pressureOf } from "../../application/jobs/ResourceMonitor.ts"
import { NodeResourceMonitor, processTreeBytes } from "./NodeResourceMonitor.ts"

describe("memory monitoring", () => {
  it("rates pressure against the limit", () => {
    expect(pressureOf({ usedBytes: 500, limitBytes: 1000 })).toBe("ok")
    expect(pressureOf({ usedBytes: 800, limitBytes: 1000 })).toBe("high")
    expect(pressureOf({ usedBytes: 950, limitBytes: 1000 })).toBe("critical")
    expect(pressureOf({ usedBytes: 950, limitBytes: 0 })).toBe("ok")
  })

  it("measures this process (and its children) against a set limit", async () => {
    const tree = await processTreeBytes()
    expect(tree).toBeGreaterThan(10 * 1024 * 1024)
    const reading = await Effect.runPromise(Effect.gen(function*() {
      return yield* (yield* ResourceMonitor).memory
    }).pipe(Effect.provide(NodeResourceMonitor.layer({ limitMb: 4096 }))))
    expect(reading.usedBytes).toBeGreaterThan(0)
    expect(reading.limitBytes).toBeGreaterThan(0)
  })
})
