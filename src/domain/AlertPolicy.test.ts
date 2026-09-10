import { describe, expect, it } from "vitest"
import { DateTime } from "effect"
import { DOWN_COOLDOWN_MS, evaluateAlert } from "./AlertPolicy.ts"

const at = (iso: string) => DateTime.makeUnsafe(new Date(iso))

const NO_PREV = undefined

describe("evaluateAlert", () => {
  it("does not alert on first failure", () => {
    const action = evaluateAlert({
      paused: false,
      previousSuccess: true,
      currentSuccess: false,
      lastDownSentAt: NO_PREV,
      now: at("2026-02-01T00:10:00Z"),
    })
    expect(action).toBe("none")
  })

  it("does not alert on the very first check failure (no history)", () => {
    const action = evaluateAlert({
      paused: false,
      previousSuccess: undefined,
      currentSuccess: false,
      lastDownSentAt: NO_PREV,
      now: at("2026-02-01T00:10:00Z"),
    })
    expect(action).toBe("none")
  })

  it("alerts down on two consecutive failures", () => {
    const action = evaluateAlert({
      paused: false,
      previousSuccess: false,
      currentSuccess: false,
      lastDownSentAt: NO_PREV,
      now: at("2026-02-01T00:15:00Z"),
    })
    expect(action).toBe("down")
  })

  it("alerts recovery on success after down", () => {
    const action = evaluateAlert({
      paused: false,
      previousSuccess: false,
      currentSuccess: true,
      lastDownSentAt: at("2026-02-01T00:15:00Z"),
      now: at("2026-02-01T00:20:00Z"),
    })
    expect(action).toBe("recovery")
  })

  it("throttles down alert within the 30-minute cooldown window", () => {
    const action = evaluateAlert({
      paused: false,
      previousSuccess: false,
      currentSuccess: false,
      lastDownSentAt: at("2026-02-01T00:15:00Z"),
      now: at("2026-02-01T00:25:00Z"),
    })
    expect(action).toBe("throttled")
  })

  it("alerts down again once the cooldown window has elapsed", () => {
    const action = evaluateAlert({
      paused: false,
      previousSuccess: false,
      currentSuccess: false,
      lastDownSentAt: at("2026-02-01T00:15:00Z"),
      now: at(`2026-02-01T00:${Math.floor(15 + DOWN_COOLDOWN_MS / 60_000)}:00Z`),
    })
    expect(action).toBe("down")
  })

  it("does not alert when paused, even with consecutive failures", () => {
    const action = evaluateAlert({
      paused: true,
      previousSuccess: false,
      currentSuccess: false,
      lastDownSentAt: NO_PREV,
      now: at("2026-02-01T00:15:00Z"),
    })
    expect(action).toBe("none")
  })
})