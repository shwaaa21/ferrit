import { describe, expect, it } from "vitest"
import { computeUptimeStats } from "./UptimeStats.ts"
import type { CheckSample } from "./UptimeStats.ts"

const sample = (success: boolean, latencyMs: number): CheckSample => ({ success, latencyMs })

describe("UptimeStats", () => {
  it("computes 90% uptime over 7d for 9 successes out of 10 checks", () => {
    const checks = [
      ...Array.from({ length: 9 }, () => sample(true, 100)),
      sample(false, 500),
    ]
    const stats = computeUptimeStats(checks)
    expect(stats.total).toBe(10)
    expect(stats.succeeded).toBe(9)
    expect(stats.failed).toBe(1)
    expect(stats.uptimePct).toBeCloseTo(90, 5)
  })

  it("computes p50/p95 latency with nearest-rank", () => {
    const latencies = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
    const checks = latencies.map((latencyMs) => sample(true, latencyMs))
    const stats = computeUptimeStats(checks)
    expect(stats.p50LatencyMs).toBe(50)
    expect(stats.p95LatencyMs).toBe(100)
  })

  it("returns 0% and undefined latencies when there are no checks", () => {
    const stats = computeUptimeStats([])
    expect(stats.total).toBe(0)
    expect(stats.uptimePct).toBe(0)
    expect(stats.p50LatencyMs).toBeUndefined()
    expect(stats.p95LatencyMs).toBeUndefined()
  })
})
