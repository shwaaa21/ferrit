import { describe, expect, it } from "vitest"
import { describeTarget } from "./parseAutoTestScript.ts"
import { secretNameFor, targetFromFacts } from "./recordedTarget.ts"

const written = (facts: Parameters<typeof targetFromFacts>[0]) => {
  const target = targetFromFacts(facts)
  return target === undefined ? undefined : describeTarget(target)
}

describe("targetFromFacts", () => {
  it("writes an element by its role and name", () => {
    expect(written({ role: "button", name: "Add to basket", index: 0, count: 1 })).toBe('the button "Add to basket"')
    expect(written({ role: "textbox", name: "Email", index: 0, count: 1 })).toBe('the field "Email"')
    expect(written({ role: "generic", name: "Sale", index: 0, count: 1 })).toBe('"Sale"')
  })

  it("says which one when several match", () => {
    expect(written({ role: "link", name: "Read more", index: 1, count: 3 })).toBe('the second link "Read more"')
    expect(written({ role: "link", name: "Read more", index: 2, count: 3 })).toBe('the last link "Read more"')
  })

  it("falls back to a selector without a usable name, keeping the name when there is one", () => {
    expect(written({ role: "button", name: "", css: "#close" })).toBe('css "#close"')
    expect(written({ role: "button", name: "x".repeat(200), css: "#promo" })).toBe('css "#promo"')
    expect(written({ role: "button", name: "Close", count: 0, css: "#close" })).toBe('the button "Close" using css "#close"')
    expect(targetFromFacts({ role: "button" })).toBeUndefined()
  })
})

describe("secretNameFor", () => {
  it("makes a secret name from a field label", () => {
    expect(secretNameFor("Password")).toBe("PASSWORD")
    expect(secretNameFor("Shop PIN code")).toBe("SHOP_PIN_CODE")
    expect(secretNameFor("  ")).toBe("PASSWORD")
    expect(secretNameFor("2FA code")).toBe("S_2FA_CODE")
  })
})
