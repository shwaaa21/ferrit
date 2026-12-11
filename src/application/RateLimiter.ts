import { Context, Effect, Layer } from "effect"
import { Clock } from "./Clock.ts"

// Limits how often one key (such as a client address) may do something: at
// most `limit` times in any `windowMs`. Only allowed requests count, so a
// client that keeps knocking while limited doesn't push its own wait further
// out.

export interface RateLimit {
  readonly limit: number
  readonly windowMs: number
}

export type RateDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterMs: number }

/** Keys kept before a sweep drops the ones with nothing left in their window. */
const SWEEP_AT_KEYS = 10_000

export class RateLimiter extends Context.Service<RateLimiter, {
  /** Counts one request for `key` if it's within `rate`; otherwise says how long until it would be. */
  readonly take: (key: string, rate: RateLimit) => Effect.Effect<RateDecision>
}>()("ferrit/RateLimiter") {
  /**
   * One process's memory: each API server keeps its own counts, so with N
   * servers behind a load balancer a client gets up to N times the limit.
   */
  static readonly layerInMemory = Layer.effect(
    RateLimiter,
    Effect.gen(function*() {
      const clock = yield* Clock
      // Per key, the times of its allowed requests, oldest first.
      const taken = new Map<string, Array<number>>()

      const sweep = (now: number, windowMs: number) => {
        for (const [key, times] of taken) {
          if (times.every((time) => time <= now - windowMs)) taken.delete(key)
        }
      }

      return RateLimiter.of({
        take: (key, rate) =>
          Effect.map(clock.now, (nowUtc) => {
            const now = nowUtc.epochMilliseconds
            if (taken.size >= SWEEP_AT_KEYS) sweep(now, rate.windowMs)
            const recent = (taken.get(key) ?? []).filter((time) => time > now - rate.windowMs)
            const oldest = recent[0]
            if (recent.length >= rate.limit && oldest !== undefined) {
              taken.set(key, recent)
              return { allowed: false, retryAfterMs: oldest + rate.windowMs - now } as const
            }
            recent.push(now)
            taken.set(key, recent)
            return { allowed: true } as const
          }),
      })
    }),
  )
}
