import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { TeamSwitcher } from "./TeamSwitcher.tsx"
import { TeamMembers } from "./TeamMembers.tsx"

describe("TeamSwitcher", () => {
  it("shows the current team and lists all teams", () => {
    const html = renderToStaticMarkup(
      <TeamSwitcher
        teams={[
          { id: "t1", name: "Alpha" },
          { id: "t2", name: "Beta" },
        ]}
        currentTeamId="t1"
        onChange={() => {}}
      />,
    )
    expect(html).toContain("Alpha")
    expect(html).toContain("Beta")
    expect(html).toContain("Current team")
    expect(html).toContain('aria-label="Team"')
  })
})

describe("TeamMembers", () => {
  it("renders members with role badges and an invite form", () => {
    const html = renderToStaticMarkup(
      <TeamMembers
        members={[
          { userId: "u1", email: "owner@example.com", role: "owner" },
          { userId: "u2", email: "viewer@example.com", role: "viewer" },
        ]}
        onInvite={() => {}}
      />,
    )
    expect(html).toContain("owner@example.com")
    expect(html).toContain("owner")
    expect(html).toContain("viewer")
    expect(html).toContain("Invite member")
  })
})
