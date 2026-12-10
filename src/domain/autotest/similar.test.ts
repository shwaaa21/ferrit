import { describe, expect, it } from "vitest"
import { closestMatch } from "./similar.ts"

describe("closestMatch", () => {
  it("finds near spellings and longer labels that contain the text", () => {
    expect(closestMatch("Add to bag", ["Search", "Add to basket", "Basket"])).toBe("Add to basket")
    expect(closestMatch("Sign in", ["Home", "Sign In to your account"])).toBe("Sign In to your account")
    expect(closestMatch("Chekout", ["Checkout", "Basket"])).toBe("Checkout")
  })

  it("returns nothing when nothing is close", () => {
    expect(closestMatch("Pay now", ["Home", "Search", "Basket"])).toBeUndefined()
    expect(closestMatch("", ["Home"])).toBeUndefined()
  })

  it("ignores exact matches (they would have been found) and blank text", () => {
    expect(closestMatch("Basket", ["basket", "  ", "Baskets"])).toBe("Baskets")
  })
})
