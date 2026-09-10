export interface CheckSample {
  readonly success: boolean
  readonly latencyMs: number
}

export interface UptimeStats {
  readonly total: number
  readonly succeeded: number
  readonly failed: number
  readonly uptimePct: number
  readonly p50LatencyMs: number | undefined
  readonly p95LatencyMs: number | undefined
}

const percentileNearestRank = (sorted: ReadonlyArray<number>, p: number): number | undefined => {
  if (sorted.length === 0) {
    return undefined
  }
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(Math.max(rank - 1, 0), sorted.length - 1)]
}

export const computeUptimeStats = (checks: ReadonlyArray<CheckSample>): UptimeStats => {
  const total = checks.length
  const succeeded = checks.filter((c) => c.success).length
  const failed = total - succeeded
  const uptimePct = total === 0 ? 0 : (succeeded / total) * 100
  const latencies = [...checks.map((c) => c.latencyMs)].sort((a, b) => a - b)
  return {
    total,
    succeeded,
    failed,
    uptimePct,
    p50LatencyMs: percentileNearestRank(latencies, 50),
    p95LatencyMs: percentileNearestRank(latencies, 95),
  }
}
