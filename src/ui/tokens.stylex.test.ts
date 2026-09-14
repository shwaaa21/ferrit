import { describe, expect, it } from "vitest"
import { readFileSync, existsSync } from "node:fs"
import { resolve } from "node:path"

describe("Ferrit design tokens", () => {
  const tokensPath = resolve(__dirname, "./tokens.stylex.ts")

  it("defines Ferrit tokens via StyleX defineVars", () => {
    expect(existsSync(tokensPath)).toBe(true)

    const source = readFileSync(tokensPath, "utf-8")
    expect(source).toContain("defineVars")

    // Semantic color system — per docs/architecture.md:9.2
    expect(source).toContain("bg")
    expect(source).toContain("accent")
    expect(source).toContain("statusUp")
    expect(source).toContain("statusDown")
    expect(source).toContain("statusPaused")
    expect(source).toContain("statusPending")

    // Typography + shape
    expect(source).toContain("fontSans")
    expect(source).toContain("radius")
    expect(source).toContain("maxWidth")
  })

  it("supports dark mode via prefers-color-scheme", () => {
    const source = readFileSync(tokensPath, "utf-8")
    expect(source).toContain("prefers-color-scheme")
  })

  it("has no Tailwind remnants", () => {
    const source = readFileSync(tokensPath, "utf-8")
    expect(source).not.toContain("@theme")
    expect(source).not.toContain("tailwindcss")
  })
})
