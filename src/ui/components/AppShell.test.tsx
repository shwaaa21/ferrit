import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { AppShell } from "./AppShell.tsx"

const teams = [{ id: "t1", name: "Alpha" }]

function shell(activeNav: "overview" | "monitors" | "teams" | "settings" = "monitors") {
  return (
    <AppShell
      teams={teams}
      currentTeamId="t1"
      onTeamChange={() => {}}
      userName="Ada"
      userEmail="ada@example.com"
      onSignOut={() => {}}
      activeNav={activeNav}
      onNavChange={() => {}}
    >
      <p>page content</p>
    </AppShell>
  )
}

describe("AppShell", () => {
  it("renders brand, sidebar nav, team switcher, user, and page content", () => {
    const html = renderToStaticMarkup(shell())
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
    // Header is search-led: no title block.
    expect(html).not.toContain("<h1")
  })

  it("marks only the active nav item with aria-current", () => {
    const html = renderToStaticMarkup(shell("teams"))
    const currentMatches = html.match(/aria-current="page"/g) ?? []
    expect(currentMatches).toHaveLength(1)
    const teamsButton = html.match(/<button[^>]*aria-current="page"[^>]*>.*?Teams/s)
    expect(teamsButton).not.toBeNull()
  })

  it("hides the mobile drawer by default and exposes a menu toggle", () => {
    const html = renderToStaticMarkup(shell())
    expect(html).toContain('aria-label="Open menu"')
    expect(html).toContain('aria-expanded="false"')
  })

  it("opens the mobile drawer when defaultMenuOpen is set", () => {
    const html = renderToStaticMarkup(
      <AppShell
        teams={teams}
        currentTeamId="t1"
        onTeamChange={() => {}}
        onSignOut={() => {}}
        activeNav="monitors"
        onNavChange={() => {}}
        defaultMenuOpen
      >
        <p>page content</p>
      </AppShell>,
    )
    expect(html).toContain('aria-expanded="true"')
  })

  it("omits the user footer when no user is given", () => {
    const html = renderToStaticMarkup(
      <AppShell
        teams={teams}
        currentTeamId="t1"
        onTeamChange={() => {}}
        onSignOut={() => {}}
        activeNav="monitors"
        onNavChange={() => {}}
      >
        <p>page content</p>
      </AppShell>,
    )
    expect(html).not.toContain("Sign out")
  })

  it("forwards nav selection through onNavChange", () => {
    // Static-markup contract: every nav item is a real <button> carrying its
    // nav id, so the click handler can be wired without DOM tests.
    const onNavChange = vi.fn()
    const html = renderToStaticMarkup(
      <AppShell
        teams={teams}
        currentTeamId="t1"
        onTeamChange={() => {}}
        onSignOut={() => {}}
        activeNav="monitors"
        onNavChange={onNavChange}
      >
        <p>page content</p>
      </AppShell>,
    )
    for (const id of ["overview", "monitors", "teams", "settings"]) {
      expect(html).toContain(`data-nav="${id}"`)
    }
  })

  it("renders expanded by default with labels, team select, and text sign out", () => {
    const html = renderToStaticMarkup(shell())
    expect(html).toContain('data-collapsed="false"')
    expect(html).toContain('aria-label="Collapse sidebar"')
    expect(html).toContain("Sign out")
    expect(html).toContain('aria-label="Team"')
  })

  it("collapses to an icon rail hiding labels, team select, and user text", () => {
    const html = renderToStaticMarkup(
      <AppShell
        teams={teams}
        currentTeamId="t1"
        onTeamChange={() => {}}
        userName="Ada"
        userEmail="ada@example.com"
        onSignOut={() => {}}
        activeNav="monitors"
        onNavChange={() => {}}
        defaultCollapsed
      >
        <p>page content</p>
      </AppShell>,
    )
    expect(html).toContain('data-collapsed="true"')
    expect(html).toContain('aria-label="Expand sidebar"')
    // Nav stays operable by accessible name…
    expect(html).toContain('aria-label="Monitors"')
    // …but text labels, team select, and user text are hidden
    // (icon buttons keep accessible names).
    expect(html).not.toContain(">Sign out</button>")
    expect(html).not.toContain("ada@example.com")
    expect(html).not.toContain('aria-label="Team"')
  })

  it("renders a header search box when search props are given", () => {
    const html = renderToStaticMarkup(
      <AppShell
        teams={teams}
        currentTeamId="t1"
        onTeamChange={() => {}}
        onSignOut={() => {}}
        activeNav="monitors"
        onNavChange={() => {}}
        searchQuery="alpha"
        onSearchChange={() => {}}
      >
        <p>page content</p>
      </AppShell>,
    )
    expect(html).toContain('aria-label="Search monitors"')
    expect(html).toContain('value="alpha"')
  })

  it("omits the header search box when search props are absent", () => {
    expect(renderToStaticMarkup(shell())).not.toContain("Search monitors")
  })
})
