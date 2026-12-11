import { describe, expect, it } from "vitest"
import { Redacted } from "effect"
import { emailOptionsFromEnv } from "./emailOptions.ts"

describe("emailOptionsFromEnv", () => {
  it("logs email when no provider is configured, as in development", () => {
    expect(emailOptionsFromEnv({})).toEqual({ kind: "console" })
  })

  it("sends through Resend when it has a key and a sender, keeping the key redacted", () => {
    const options = emailOptionsFromEnv({ RESEND_API_KEY: "re_live_abc", EMAIL_FROM: "Ferrit <alerts@example.com>" })
    expect(options.kind).toBe("resend")
    if (options.kind !== "resend") throw new Error("expected resend")
    expect(options.from).toBe("Ferrit <alerts@example.com>")
    expect(Redacted.value(options.apiKey)).toBe("re_live_abc")
    expect(String(options.apiKey)).not.toContain("re_live_abc")
  })

  it("refuses to start with a key but no sender, rather than failing on the first alert", () => {
    expect(() => emailOptionsFromEnv({ RESEND_API_KEY: "re_live_abc" })).toThrow(/EMAIL_FROM/)
    expect(() => emailOptionsFromEnv({ RESEND_API_KEY: "re_live_abc", EMAIL_FROM: "alerts" })).toThrow(/EMAIL_FROM/)
  })

  it("treats a blank key as no key", () => {
    expect(emailOptionsFromEnv({ RESEND_API_KEY: "  ", EMAIL_FROM: "alerts@example.com" })).toEqual({ kind: "console" })
  })
})
