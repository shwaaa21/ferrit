import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { Dashboard } from "./Dashboard.tsx"

describe("Dashboard", () => {
  it("shows empty state scoped to the current team", () => {
    const html = renderToStaticMarkup(
      <Dashboard
        teams={[{ id: "t1", name: "Alpha" }]}
        currentTeamId="t1"
        monitors={[]}
        checks={[]}
        state="success"
        onRetry={() => {}}
        searchQuery=""
      />,
    )
    expect(html).toContain("Alpha")
    expect(html).toContain("Create your first monitor")
  })

  it("shows only the current team's monitors", () => {
    const html = renderToStaticMarkup(
      <Dashboard
        teams={[
          { id: "t1", name: "Alpha" },
          { id: "t2", name: "Beta" },
        ]}
        currentTeamId="t1"
        monitors={[
          { id: "m1", teamId: "t1", name: "Alpha site", url: "https://alpha.example.com", status: "up" },
          { id: "m2", teamId: "t2", name: "Beta site", url: "https://beta.example.com", status: "up" },
        ]}
        checks={[]}
        state="success"
        onRetry={() => {}}
        searchQuery=""
      />,
    )
    expect(html).toContain("Alpha site")
    expect(html).not.toContain("Beta site")
  })

  it("filters monitors by the lifted search query", () => {
    const html = renderToStaticMarkup(
      <Dashboard
        teams={[{ id: "t1", name: "Alpha" }]}
        currentTeamId="t1"
        monitors={[
          { id: "m1", teamId: "t1", name: "Alpha site", url: "https://alpha.example.com", status: "up" },
          { id: "m2", teamId: "t1", name: "Gamma site", url: "https://gamma.example.com", status: "up" },
        ]}
        checks={[]}
        state="success"
        onRetry={() => {}}
        searchQuery="gamma"
      />,
    )
    expect(html).toContain("Gamma site")
    expect(html).not.toContain("Alpha site")
  })

  it("renders no app chrome — header, sidebar, and team switcher belong to AppShell", () => {
    const html = renderToStaticMarkup(
      <Dashboard
        teams={[{ id: "t1", name: "Alpha" }]}
        currentTeamId="t1"
        monitors={[]}
        checks={[]}
        state="success"
        onRetry={() => {}}
        searchQuery=""
      />,
    )
    expect(html).not.toContain("<header")
    expect(html).not.toContain("<aside")
    expect(html).not.toContain("<select")
    expect(html).not.toContain('aria-label="Team"')
  })
})
