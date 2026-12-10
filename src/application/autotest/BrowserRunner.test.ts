import { describe, expect, it } from "vitest"
import { resolveRunOptions } from "./BrowserRunner.ts"

describe("resolveRunOptions", () => {
  it("fills in defaults", () => {
    expect(resolveRunOptions()).toMatchObject({
      browser: "chromium",
      device: "desktop",
      actionTimeoutMs: 15_000,
      navigationTimeoutMs: 30_000,
      runTimeoutMs: 120_000,
      blockRequests: [],
    })
  })

  it("caps limits and ignores nonsense values", () => {
    expect(resolveRunOptions({ actionTimeoutMs: 90_000, runTimeoutMs: 3_600_000, navigationTimeoutMs: -1 })).toMatchObject({
      actionTimeoutMs: 30_000,
      runTimeoutMs: 300_000,
      navigationTimeoutMs: 30_000,
    })
  })

  it("drops blank block patterns", () => {
    expect(resolveRunOptions({ blockRequests: ["analytics", " "] }).blockRequests).toEqual(["analytics"])
  })
})
