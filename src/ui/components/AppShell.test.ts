import { describe, expect, it } from "vitest"
import { renderSlotted } from "../testing.ts"
import { AppShell, type AppNavId } from "./AppShell.ts"

const teams = [{ id: "t1", name: "Alpha" }]

const renderShell = (opts: {
  activeNav?: AppNavId
  userName?: string
  userEmail?: string
  searchQuery?: string
  props?: Record<string, unknown>
} = {}) =>
  renderSlotted(
    AppShell as never,
    {
      teams,
      currentTeamId: "t1",
      activeNav: opts.activeNav ?? "monitors",
      ...(opts.userName !== undefined ? { userName: opts.userName } : {}),
      ...(opts.userEmail !== undefined ? { userEmail: opts.userEmail } : {}),
      ...(opts.searchQuery !== undefined ? { searchQuery: opts.searchQuery } : {}),
      ...opts.props,
    },
    (h) => ({ content: h.p.children("page content") }),
  )

describe("AppShell", () => {
  it("renders brand, sidebar nav, team switcher, user, and page content", async () => {
    const html = await renderShell({ userName: "Ada", userEmail: "ada@example.com" })
    expect(html).toContain("Ferrit")
    expect(html).toContain("Overview")
    expect(html).toContain("Monitors")
    expect(html).toContain("Teams")
    expect(html).toContain("Settings")
    expect(html).toContain("Alpha")
    expect(html).toContain("Ada")
    expect(html).toContain("ada@example.com")
    expect(html).toContain("Sign out")
    expect(html).toContain("page content")
    expect(html).not.toContain("<h1")
  })

  it("marks only the active nav item with aria-current", async () => {
    const html = await renderShell({ activeNav: "teams" })
    const currentMatches = html.match(/aria-current="page"/g) ?? []
    expect(currentMatches).toHaveLength(1)
    expect(html).toMatch(/<button[^>]*aria-current="page"[^>]*>.*?Teams/s)
  })

  it("hides the mobile drawer by default and exposes a menu toggle", async () => {
    const html = await renderShell()
    expect(html).toContain('aria-label="Open menu"')
    expect(html).toContain('aria-expanded="false"')
  })

  it("omits the user footer when no user is given", async () => {
    expect(await renderShell()).not.toContain("Sign out")
  })

  it("renders nav items as real buttons carrying their nav id", async () => {
    const html = await renderShell()
    for (const id of ["overview", "monitors", "teams", "settings"]) {
      expect(html).toContain(`data-nav="${id}"`)
    }
  })

  it("renders expanded by default with labels, team select, and text sign out", async () => {
    const html = await renderShell({ userName: "Ada" })
    expect(html).toContain('data-collapsed="false"')
    expect(html).toContain('aria-label="Collapse sidebar"')
    expect(html).toContain("Sign out")
    expect(html).toContain('aria-label="Team"')
  })

  it("renders a header search box", async () => {
    const html = await renderShell({ searchQuery: "alpha" })
    expect(html).toContain('aria-label="Search monitors"')
    expect(html).toContain('value="alpha"')
  })
})
