import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { DEFAULT_TICK_INTERVAL_MS, startTicker, tickerConfigFromEnv } from "./ticker.ts"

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

  it("reports tick failures through onError without stopping", async () => {    let calls = 0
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

describe("tickerConfigFromEnv", () => {
  it("is enabled every minute by default", () => {
    expect(tickerConfigFromEnv({})).toEqual({ enabled: true, intervalMs: DEFAULT_TICK_INTERVAL_MS })
    expect(DEFAULT_TICK_INTERVAL_MS).toBe(60_000)
  })

  it("can be disabled via TICKER_ENABLED", () => {
    expect(tickerConfigFromEnv({ TICKER_ENABLED: "0" }).enabled).toBe(false)
    expect(tickerConfigFromEnv({ TICKER_ENABLED: "false" }).enabled).toBe(false)
    expect(tickerConfigFromEnv({ TICKER_ENABLED: "no" }).enabled).toBe(false)
    expect(tickerConfigFromEnv({ TICKER_ENABLED: "1" }).enabled).toBe(true)
  })

  it("accepts a custom positive interval and ignores garbage", () => {
    expect(tickerConfigFromEnv({ TICKER_INTERVAL_MS: "5000" })).toEqual({ enabled: true, intervalMs: 5000 })
    expect(tickerConfigFromEnv({ TICKER_INTERVAL_MS: "0" }).intervalMs).toBe(DEFAULT_TICK_INTERVAL_MS)
    expect(tickerConfigFromEnv({ TICKER_INTERVAL_MS: "-3" }).intervalMs).toBe(DEFAULT_TICK_INTERVAL_MS)
    expect(tickerConfigFromEnv({ TICKER_INTERVAL_MS: "soon" }).intervalMs).toBe(DEFAULT_TICK_INTERVAL_MS)
  })
})
