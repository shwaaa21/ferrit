import { describe, expect, it } from "vitest"
import { DateTime, Effect, Exit } from "effect"
import { makeMonitor, monitorKind, toSafeJSON, type MakeMonitorInput } from "./Monitor.ts"
import { secretNamesIn } from "./journey/JourneySettings.ts"

const now = DateTime.makeUnsafe(new Date("2026-12-10T10:00:00Z"))
const SCRIPT = `# Log in
Go to https://shop.example.com/login
Type "{{secret.SHOP_EMAIL}}" into "Email"
Type "{{secret.SHOP_PASSWORD}}" into "Password"
Click "Sign in"
Expect to see "Welcome back"`

const base: MakeMonitorInput = {
  id: "m1",
  teamId: "t1",
  createdByUserId: "u1",
  kind: "journey",
  name: "Login",
  url: "",
  script: SCRIPT,
  intervalMinutes: 5,
  timeoutMs: 15_000,
  paused: false,
  createdAt: now,
  updatedAt: now,
}

const make = (overrides: Partial<MakeMonitorInput>) => Effect.runPromiseExit(makeMonitor({ ...base, ...overrides }))
const errorOf = async (overrides: Partial<MakeMonitorInput>): Promise<{ field?: string; message: string }> => {
  const exit = await make(overrides)
  if (Exit.isSuccess(exit)) throw new Error("expected a validation error")
  return JSON.parse(JSON.stringify(exit.cause)).failures?.[0]?.error ?? JSON.parse(JSON.stringify(exit.cause))
}

describe("journey monitors", () => {
  it("takes the URL from the script's first Go to and defaults the settings", async () => {
    const exit = await make({})
    if (!Exit.isSuccess(exit)) throw new Error(JSON.stringify(exit.cause))
    const monitor = exit.value
    expect(monitorKind(monitor)).toBe("journey")
    expect(monitor.url).toBe("https://shop.example.com/login")
    expect(monitor.journeySettings).toEqual({ browser: "chromium", device: "desktop" })
    expect(toSafeJSON(monitor)).toMatchObject({ kind: "journey", script: SCRIPT, journeySettings: { browser: "chromium", device: "desktop" } })
  })

  it("keeps chosen settings", async () => {
    const exit = await make({ journeySettings: { browser: "webkit", device: "mobile", blockRequests: ["analytics"] } })
    expect(Exit.isSuccess(exit) && exit.value.journeySettings).toEqual({ browser: "webkit", device: "mobile", blockRequests: ["analytics"] })
  })

  it("rejects a script that doesn't parse, with the parser's message", async () => {
    expect(JSON.stringify(await errorOf({ script: 'Go to https://shop.example.com\nClik "Sign in"' })))
      .toContain('Line 2: unknown action \\"Clik\\". Did you mean \\"Click\\"?')
  })

  it("requires a script that starts at a full, literal URL", async () => {
    expect(JSON.stringify(await errorOf({ script: " " }))).toContain("Write the journey's script")
    expect(JSON.stringify(await errorOf({ script: "Go to https://{{secret.HOST}}/login\nReload" }))).toContain("Start the journey with a Go to line and a full URL")
  })

  it("runs journeys at most every 5 minutes", async () => {
    expect(JSON.stringify(await errorOf({ intervalMinutes: 1 }))).toContain("Journeys run at most every 5 minutes")
  })

  it("keeps HTTP-only and journey-only fields apart", async () => {
    expect(JSON.stringify(await errorOf({ headers: { "X-A": "1" } }))).toContain("belong to HTTP monitors")
    expect(JSON.stringify(await errorOf({ kind: "http", url: "https://example.com" }))).toContain("belong to journey monitors")
  })

  it("rejects bad settings", async () => {
    expect(JSON.stringify(await errorOf({ journeySettings: { browser: "chromium", device: "desktop", blockRequests: [""] } })))
      .toContain("Each blocked pattern must be 1-200 characters.")
  })

  it("treats monitors saved before journeys as HTTP", () => {
    expect(monitorKind({})).toBe("http")
  })

  it("lists the secrets a script uses", () => {
    expect(secretNamesIn(SCRIPT)).toEqual(["SHOP_EMAIL", "SHOP_PASSWORD"])
    expect(secretNamesIn("Go to https://x.com")).toEqual([])
  })
})
