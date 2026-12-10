import { describe, expect, it } from "vitest"
import { isoDay, makeRandomValues, maskSecrets, resolveVariables } from "./variables.ts"
import { firstFailure, summarizeResult, type AutoTestResult } from "./AutoTestResult.ts"

const sources = {
  secrets: new Map([["SHOP_PASSWORD", "hunter2-secret"], ["PIN", "12"]]),
  remembered: new Map([["order", "A-1001"]]),
  random: new Map([["email", "ferrit-x@example.com"]]),
  today: "2026-12-10",
}

describe("resolveVariables", () => {
  it("fills in secrets, remembered values, random values and today", () => {
    expect(resolveVariables("{{secret.SHOP_PASSWORD}}", sources)).toEqual({ ok: true, value: "hunter2-secret" })
    expect(resolveVariables("Order {{ order }} on {{today}} for {{random.email}}", sources))
      .toEqual({ ok: true, value: "Order A-1001 on 2026-12-10 for ferrit-x@example.com" })
    expect(resolveVariables("no variables", sources)).toEqual({ ok: true, value: "no variables" })
  })

  it("names a missing secret or value instead of using an empty string", () => {
    expect(resolveVariables("{{secret.API_KEY}}", sources))
      .toEqual({ ok: false, message: "the secret API_KEY isn't set for this auto test." })
    expect(resolveVariables("{{basket}}", sources)).toEqual({ ok: false, message: "{{basket}} has no value yet." })
  })
})

describe("maskSecrets", () => {
  it("replaces secret values with their placeholder", () => {
    expect(maskSecrets('couldn\'t type "hunter2-secret" into "Password"', sources.secrets))
      .toBe('couldn\'t type "{{secret.SHOP_PASSWORD}}" into "Password"')
  })

  it("leaves very short values alone and masks the longest secret first", () => {
    const secrets = new Map([["A", "abc"], ["B", "abcdef"]])
    expect(maskSecrets("abcdef abc 12", secrets)).toBe("{{secret.B}} {{secret.A}} 12")
    expect(maskSecrets("PIN 12", sources.secrets)).toBe("PIN 12")
  })
})

describe("makeRandomValues", () => {
  it("makes the same values from the same random source", () => {
    let seed = 0
    const next = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
    const first = makeRandomValues(next)
    seed = 0
    expect(makeRandomValues(next)).toEqual(first)
    expect(first.get("email")).toMatch(/^ferrit-[a-z0-9]{10}@example\.com$/)
    expect(first.get("number")).toMatch(/^\d{6}$/)
  })

  it("formats today in UTC", () => {
    expect(isoDay(new Date("2026-12-10T23:30:00Z"))).toBe("2026-12-10")
  })
})

describe("summarizeResult", () => {
  const base: AutoTestResult = {
    status: "passed",
    startedAt: "2026-12-10T10:00:00Z",
    durationMs: 4210,
    steps: [],
    screenshots: [],
    consoleErrors: [],
    failedRequests: [],
  }

  it("summarises a pass and a failure", () => {
    expect(summarizeResult(base)).toBe("Passed in 4.2s")
    const failed: AutoTestResult = {
      ...base,
      status: "failed",
      failedLine: 3,
      steps: [{
        line: 1,
        status: "failed",
        actions: [
          { line: 1, description: "Go to https://x", status: "passed", durationMs: 10, notes: [] },
          { line: 3, description: 'Click "Pay"', status: "failed", durationMs: 10, notes: [], error: 'couldn\'t find "Pay".' },
        ],
      }],
    }
    expect(firstFailure(failed)?.line).toBe(3)
    expect(summarizeResult(failed)).toBe('Failed at line 3 after 4.2s: couldn\'t find "Pay".')
  })
})
