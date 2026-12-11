import { Context, Effect, Layer } from "effect"

// How much memory the worker and its browsers use, against its limit (J5). The
// worker stops taking runs as it nears the limit and replaces its browsers if
// it gets close, rather than letting the machine run out.

export interface MemoryReading {
  readonly usedBytes: number
  readonly limitBytes: number
}

export type MemoryPressure = "ok" | "high" | "critical"

export interface PressureThresholds {
  /** Stop taking new runs at this share of the limit. Default 0.8. */
  readonly high: number
  /** Also replace the browsers (freeing what they've built up) at this share. Default 0.9. */
  readonly critical: number
}

export const DEFAULT_THRESHOLDS: PressureThresholds = { high: 0.8, critical: 0.9 }

export const pressureOf = (reading: MemoryReading, thresholds: PressureThresholds = DEFAULT_THRESHOLDS): MemoryPressure => {
  if (reading.limitBytes <= 0) return "ok"
  const share = reading.usedBytes / reading.limitBytes
  return share >= thresholds.critical ? "critical" : share >= thresholds.high ? "high" : "ok"
}

export class ResourceMonitor extends Context.Service<ResourceMonitor, {
  readonly memory: Effect.Effect<MemoryReading>
}>()("ferrit/ResourceMonitor") {
  /** A fixed or scripted reading, for tests. */
  static readonly layerFixed = (read: () => MemoryReading) => Layer.succeed(ResourceMonitor, ResourceMonitor.of({ memory: Effect.sync(read) }))
}
