import { describe, expect, it } from "vitest"
import { DateTime, Effect } from "effect"

const runCreate = async (overrides: Record<string, unknown> = {}) => {
  const { makeMonitor } = await import("./Monitor.ts")
  const now = DateTime.makeUnsafe(new Date("2026-01-01T00:00:00Z"))
  return Effect.runPromiseExit(
    makeMonitor({
      id: "mon-1",
      teamId: "team-1",
      createdByUserId: "user-1",
      name: "My Shop",
      url: "https://example.com",
      intervalMinutes: 5,
      timeoutMs: 10000,
      paused: false,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    }),
  )
}

describe("Monitor core validation", () => {
  it("rejects url without scheme", async () => {
    const { Exit } = await import("effect")
    const exit = await runCreate({ url: "example.com/no-scheme" })
    expect(Exit.isFailure(exit)).toBe(true)
  })

  it("rejects name longer than 80 chars", async () => {
    const { Exit } = await import("effect")
    const exit = await runCreate({ name: "x".repeat(81) })
    expect(Exit.isFailure(exit)).toBe(true)
  })

  it("returns ValidationError for intervalMinutes not in enum", async () => {
    const { Exit } = await import("effect")
    const exit = await runCreate({ intervalMinutes: 7 })
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(String(exit.cause)).toContain("ValidationError")
    }
  })

  it("derives nextCheckAt as now + interval when never checked", async () => {
    const { Exit } = await import("effect")
    const exit = await runCreate({})
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      const monitor = exit.value
      const expected = DateTime.makeUnsafe(new Date("2026-01-01T00:05:00Z"))
      expect(DateTime.toDateUtc(monitor.nextCheckAt).getTime()).toBe(
        DateTime.toDateUtc(expected).getTime(),
      )
    }
  })
})

describe("Monitor headers", () => {
  it("accepts valid headers map", async () => {
    const { Exit } = await import("effect")
    const exit = await runCreate({ headers: { Authorization: "Bearer x", "X-Custom": "v" } })
    expect(Exit.isSuccess(exit)).toBe(true)
  })

  it("rejects headers with forbidden key 'host'", async () => {
    const { Exit } = await import("effect")
    const exit = await runCreate({ headers: { host: "evil.com" } })
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(String(exit.cause)).toContain("ValidationError")
    }
  })

  it("rejects headers exceeding 10 entries or 4KB", async () => {
    const { Exit } = await import("effect")
    const many: Record<string, string> = {}
    for (let i = 0; i < 11; i++) many[`X-H-${i}`] = "v"
    const tooMany = await runCreate({ headers: many })
    expect(Exit.isFailure(tooMany)).toBe(true)
    const big = await runCreate({ headers: { "X-Big": "y".repeat(4097) } })
    expect(Exit.isFailure(big)).toBe(true)
  })

  it("redacts sensitive headers in toSafeJSON", async () => {
    const { Exit } = await import("effect")
    const { toSafeJSON } = await import("./Monitor.ts")
    const exit = await runCreate({
      headers: { Authorization: "Bearer secret", "X-Custom": "visible" },
    })
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      const json = toSafeJSON(exit.value) as { headers?: Record<string, string> }
      expect(json.headers?.["Authorization"]).toBe("[REDACTED]")
      expect(json.headers?.["X-Custom"]).toBe("visible")
    }
  })
})
