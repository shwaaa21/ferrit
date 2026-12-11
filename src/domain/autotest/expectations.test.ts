import { describe, expect, it } from "vitest"
import { droppedExpectations, keepExpectationsMessage } from "./expectations.ts"

const BEFORE = `# Buy
Go to https://shop.example.com
Click the button "Add to bag"
Expect to see "Added to basket"
Expect the button "Checkout" to be enabled
Expect the URL to contain "/basket"
Expect "Basket" to be "1"`

describe("droppedExpectations", () => {
  it("accepts a fix that changes targets, waits and steps but keeps every claim", () => {
    const after = `# Buy
Go to https://shop.example.com
Accept cookies
Click the button "Add to basket"
Wait for "Added to basket" to appear
Expect to see "Added to basket"
Expect the button "Go to checkout" to be enabled
Expect the URL to contain "/basket"
Expect the link "Basket" to be "1"`
    expect(droppedExpectations(BEFORE, after)).toEqual([])
    expect(keepExpectationsMessage(BEFORE, after)).toBeUndefined()
  })

  it("catches a removed expectation", () => {
    const after = BEFORE.replace('Expect to see "Added to basket"\n', "")
    expect(droppedExpectations(BEFORE, after)).toEqual(['Expect to see "Added to basket"'])
  })

  it("catches weakened ones: different text, be → contain, a changed state", () => {
    const after = BEFORE
      .replace('Expect to see "Added to basket"', 'Expect to see "Added"')
      .replace('Expect "Basket" to be "1"', 'Expect "Basket" to contain "1"')
      .replace('to be enabled', "to be visible")
    expect(droppedExpectations(BEFORE, after)).toHaveLength(3)
    expect(keepExpectationsMessage(BEFORE, after)).toContain("report that instead")
  })

  it("counts repeated expectations", () => {
    const twice = 'Go to https://a.example\nExpect to see "Hi"\nReload\nExpect to see "Hi"'
    expect(droppedExpectations(twice, 'Go to https://a.example\nExpect to see "Hi"\nReload')).toEqual(['Expect to see "Hi"'])
  })
})
