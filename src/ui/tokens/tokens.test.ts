import { describe, expect, it } from "vitest"
import { readFileSync, existsSync } from "node:fs"
import { resolve } from "node:path"

describe("Ferrit design tokens", () => {
  const tokensPath = resolve(__dirname, "./tokens.css")

  it("defines Ferrit tokens file with expected CSS variables", () => {
    expect(existsSync(tokensPath)).toBe(true)

    const css = readFileSync(tokensPath, "utf-8")

    // Color system — per docs/architecture.md:9.2
    expect(css).toContain("--ferrit-bg")
    expect(css).toContain("--ferrit-accent")
    expect(css).toContain("--ferrit-success")
    expect(css).toContain("--ferrit-danger")
    expect(css).toContain("--ferrit-warning")
    expect(css).toContain("--ferrit-muted")
    expect(css).toContain("--status-up")
    expect(css).toContain("--status-down")
    expect(css).toContain("--status-paused")

    // Typography + spacing + radius
    expect(css).toContain("--ferrit-font-sans")
    expect(css).toContain("--ferrit-radius")
    expect(css).toContain("--ferrit-spacing")

    // Tailwind @theme integration
    expect(css).toContain("@theme")
  })

  it("supports dark mode via class strategy and prefers-color-scheme", () => {
    const css = readFileSync(tokensPath, "utf-8")
    expect(css).toContain(".dark")
    expect(css).toContain("prefers-color-scheme")
  })
})
