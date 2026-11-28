import { describe, expect, it } from "vitest"
import { personalTeamName } from "./betterAuth.ts"

describe("personalTeamName", () => {
  it("prefers the user's name over their email", () => {
    expect(personalTeamName("Ada", "ada@example.com")).toBe("Ada's team")
  })

  it("falls back to email when no name is set", () => {
    expect(personalTeamName("", "ada@example.com")).toBe("ada@example.com's team")
    expect(personalTeamName(undefined, "ada@example.com")).toBe("ada@example.com's team")
  })

  it("trims whitespace-only names back to email", () => {
    expect(personalTeamName("   ", "ada@example.com")).toBe("ada@example.com's team")
  })
})
