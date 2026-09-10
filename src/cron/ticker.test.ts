import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { startTicker } from "./ticker.ts"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe("startTicker", () => {
  it("runs tick immediately and then on every interval", async () => {
    let calls = 0
    const tick = () => Effect.sync(() => {
      calls += 1
    })
    const handle = startTicker(tick, { intervalMs: 20, runImmediately: true })
    await sleep(75)
    handle.stop()
    const afterStop = calls
    await sleep(40)
    expect(afterStop).toBeGreaterThanOrEqual(2)
    expect(calls).toBe(afterStop)
  })

  it("reports tick failures through onError without stopping", async () => {
    let calls = 0
    const seen: Array<string> = []
    const tick = () =>
      Effect.andThen(
        Effect.sync(() => {
          calls += 1
        }),
        Effect.fail(new Error(`boom-${calls}`)),
      )
    const handle = startTicker(tick, {
      intervalMs: 15,
      runImmediately: true,
      onError: (error) => {
        seen.push(String(error))
      },
    })
    await sleep(60)
    handle.stop()
    expect(calls).toBeGreaterThanOrEqual(2)
    expect(seen.length).toBe(calls)
    expect(seen[0]).toContain("boom-")
  })
})
