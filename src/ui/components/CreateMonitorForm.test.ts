import { describe, expect, it } from "vitest"
import { validateCreateMonitorInput, submitCreateMonitorForm } from "./CreateMonitorForm.ts"

describe("validateCreateMonitorInput", () => {
  it("accepts a valid name/url/interval", () => {
    expect(validateCreateMonitorInput({ name: "Shop", url: "https://shop.example.com", intervalMinutes: 5 })).toEqual({
      ok: true,
      value: { name: "Shop", url: "https://shop.example.com", intervalMinutes: 5 },
    })
  })

  it("rejects blank name and non-http url", () => {
    expect(validateCreateMonitorInput({ name: "  ", url: "https://shop.example.com", intervalMinutes: 5 }).ok).toBe(false)
    const badUrl = validateCreateMonitorInput({ name: "Shop", url: "not-a-url", intervalMinutes: 5 })
    expect(badUrl.ok).toBe(false)
    if (!badUrl.ok) {
      expect(badUrl.field).toBe("url")
    }
  })

  it("rejects unsupported intervals", () => {
    const result = validateCreateMonitorInput({ name: "Shop", url: "https://shop.example.com", intervalMinutes: 7 })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.field).toBe("intervalMinutes")
    }
  })
})

describe("submitCreateMonitorForm", () => {
  it("submits trimmed values and blocks invalid input", () => {
    const onSubmit = (input: unknown) => calls.push(input)
    const calls: Array<unknown> = []
    const values = new Map([
      ["name", "  Shop  "],
      ["url", "https://shop.example.com"],
      ["intervalMinutes", "5"],
    ])
    const okResult = submitCreateMonitorForm((name) => values.get(name), onSubmit)
    expect(okResult.ok).toBe(true)
    expect(calls).toEqual([{ name: "Shop", url: "https://shop.example.com", intervalMinutes: 5 }])

    const blocked: Array<unknown> = []
    const bad = submitCreateMonitorForm(() => "", (i) => blocked.push(i))
    expect(bad.ok).toBe(false)
    expect(blocked).toHaveLength(0)
  })
})
