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
        onTeamChange={() => {}}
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
        onTeamChange={() => {}}
      />,
    )
    expect(html).toContain("Alpha site")
    expect(html).not.toContain("Beta site")
  })
})
