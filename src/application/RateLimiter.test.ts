import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer } from "effect"
import { Clock } from "./Clock.ts"
import { RateLimiter } from "./RateLimiter.ts"

// A clock the test moves by hand.
const makeClock = () => {
  const state = { now: DateTime.makeUnsafe(new Date("2026-12-11T10:00:00.000Z")) }
  const layer = Layer.succeed(Clock, Clock.of({ now: Effect.sync(() => state.now) }))
  const advance = (ms: number) => {
    state.now = DateTime.add(state.now, { milliseconds: ms })
  }
  return { layer, advance }
}

const rate = { limit: 2, windowMs: 60_000 }

describe("RateLimiter.layerInMemory", () => {
  it("allows up to the limit in a window, then says how long to wait", async () => {
    const clock = makeClock()
    const decisions = await Effect.runPromise(Effect.gen(function*() {
      const limiter = yield* RateLimiter
      const first = yield* limiter.take("1.2.3.4", rate)
      clock.advance(10_000)
      const second = yield* limiter.take("1.2.3.4", rate)
      const third = yield* limiter.take("1.2.3.4", rate)
      return { first, second, third }
    }).pipe(Effect.provide(RateLimiter.layerInMemory.pipe(Layer.provide(clock.layer)))))
    expect(decisions.first.allowed).toBe(true)
    expect(decisions.second.allowed).toBe(true)
    expect(decisions.third).toEqual({ allowed: false, retryAfterMs: 50_000 })
  })

  it("counts each key on its own", async () => {
    const clock = makeClock()
    const other = await Effect.runPromise(Effect.gen(function*() {
      const limiter = yield* RateLimiter
      yield* limiter.take("1.2.3.4", rate)
      yield* limiter.take("1.2.3.4", rate)
      return yield* limiter.take("5.6.7.8", rate)
    }).pipe(Effect.provide(RateLimiter.layerInMemory.pipe(Layer.provide(clock.layer)))))
    expect(other.allowed).toBe(true)
  })

  it("lets a key in again once its oldest request leaves the window", async () => {
    const clock = makeClock()
    const later = await Effect.runPromise(Effect.gen(function*() {
      const limiter = yield* RateLimiter
      yield* limiter.take("1.2.3.4", rate)
      yield* limiter.take("1.2.3.4", rate)
      clock.advance(60_000)
      return yield* limiter.take("1.2.3.4", rate)
    }).pipe(Effect.provide(RateLimiter.layerInMemory.pipe(Layer.provide(clock.layer)))))
    expect(later.allowed).toBe(true)
  })

  it("doesn't count a refused request against the key", async () => {
    const clock = makeClock()
    const afterWindow = await Effect.runPromise(Effect.gen(function*() {
      const limiter = yield* RateLimiter
      yield* limiter.take("1.2.3.4", rate)
      yield* limiter.take("1.2.3.4", rate)
      clock.advance(30_000)
      // Refused: hammering while limited mustn't push the window further out.
      yield* limiter.take("1.2.3.4", rate)
      yield* limiter.take("1.2.3.4", rate)
      clock.advance(30_000)
      return yield* limiter.take("1.2.3.4", rate)
    }).pipe(Effect.provide(RateLimiter.layerInMemory.pipe(Layer.provide(clock.layer)))))
    expect(afterWindow.allowed).toBe(true)
  })
})
