import { describe, expect, it } from "vitest"
import { DateTime } from "effect"
import {
  claimProblem,
  claimRun,
  GuestRun,
  GuestRunResult,
  guestRunName,
  newGuestRun,
} from "./GuestRun.ts"

const at = (iso: string): DateTime.Utc => DateTime.makeUnsafe(new Date(iso))
const createdAt = at("2026-12-11T10:00:00.000Z")
const expiresAt = at("2026-12-11T10:30:00.000Z")

const result: GuestRunResult = {
  status: "passed",
  durationMs: 1200,
  summary: "Passed in 1.2s",
  steps: [
    {
      line: 2,
      title: "Find a running shoe",
      status: "passed",
      actions: [{ line: 3, description: 'Type "running shoe" into "Search"', status: "passed" }],
    },
  ],
}

const run = (overrides: Partial<Parameters<typeof newGuestRun>[0]> = {}): GuestRun =>
  newGuestRun({
    id: "run-1",
    visitorId: "visitor-1",
    claimToken: "claim-1",
    script: 'Go to https://shop.example.com\nClick "Search"',
    result,
    createdAt,
    expiresAt,
    ...overrides,
  })

describe("GuestRun", () => {
  it("is claimable by its own visitor before it expires", () => {
    expect(claimProblem(run(), { now: at("2026-12-11T10:10:00.000Z"), visitorId: "visitor-1" })).toBeUndefined()
  })

  it("cannot be claimed after it expires", () => {
    expect(claimProblem(run(), { now: expiresAt, visitorId: "visitor-1" })).toBe("expired")
  })

  it("cannot be claimed by a different visitor", () => {
    expect(claimProblem(run(), { now: at("2026-12-11T10:10:00.000Z"), visitorId: "visitor-2" })).toBe("visitor")
  })

  it("is single use: a claimed run cannot be claimed again with the same token", () => {
    const claimed = claimRun(run(), { userId: "user-1", monitorId: "monitor-1", now: at("2026-12-11T10:05:00.000Z") })
    expect(claimed.claimedAt).toBeDefined()
    expect(claimed.claimedByUserId).toBe("user-1")
    expect(claimed.monitorId).toBe("monitor-1")
    expect(claimProblem(claimed, { now: at("2026-12-11T10:06:00.000Z"), visitorId: "visitor-1" })).toBe("claimed")
  })

  it("reports a claimed run as claimed even after it expires, so the message is right", () => {
    const claimed = claimRun(run(), { userId: "user-1", monitorId: "monitor-1", now: at("2026-12-11T10:05:00.000Z") })
    expect(claimProblem(claimed, { now: at("2026-12-12T10:00:00.000Z"), visitorId: "visitor-1" })).toBe("claimed")
  })

  it("names a run from its first heading, then its first address", () => {
    expect(guestRunName("# Find a running shoe\nGo to https://shop.example.com")).toBe("Find a running shoe")
    expect(guestRunName("Go to https://shop.example.com/checkout\nClick \"Buy\"")).toBe("shop.example.com")
    expect(guestRunName("Click \"Buy\"")).toBe("Demo auto test")
  })

  it("keeps the name within a monitor's 80 characters, so a long heading can still be kept", () => {
    const heading = "Check that the full checkout journey works end-to-end for logged-in customers on mobile and desktop browsers"
    const name = guestRunName(`# ${heading}\nGo to https://shop.example.com`)
    expect(name.length).toBeLessThanOrEqual(80)
    expect(name.startsWith("Check that the full checkout journey")).toBe(true)
    expect(name.endsWith("…")).toBe(true)
  })

  it("falls back to a default name when the address has no host", () => {
    expect(guestRunName("Go to file:///etc/hosts")).toBe("Demo auto test")
  })
})
