import { describe, expect, it } from "vitest"
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { TeamSwitcher } from "./TeamSwitcher.ts"
import { TeamMembers } from "./TeamMembers.ts"

const render = async (child: (h: Html.H<never>) => unknown): Promise<string> => {
  const Wrapper = Html.component({ name: "W", model: Schema.Struct({}), message: Schema.Never })
    .make({ init: () => ({}), update: ($) => $.model, view: (h) => child(h) as never })
  const out = await Effect.runPromise(HtmlServer.renderToHtml(Wrapper, {}))
  return out.html
}

describe("TeamSwitcher", () => {
  it("shows the current team and lists all teams", async () => {
    const html = await render((h) =>
      TeamSwitcher(h, { props: { teams: [{ id: "t1", name: "Alpha" }, { id: "t2", name: "Beta" }], currentTeamId: "t1" } })
    )
    expect(html).toContain("Alpha")
    expect(html).toContain("Beta")
    expect(html).toContain("Current team")
    expect(html).toContain('aria-label="Team"')
  })
})

describe("TeamMembers", () => {
  it("renders members with role badges and an invite form", async () => {
    const html = await render((h) =>
      TeamMembers(h, {
        props: {
          members: [
            { userId: "u1", email: "owner@example.com", role: "owner" },
            { userId: "u2", email: "viewer@example.com", role: "viewer" },
          ],
        },
      })
    )
    expect(html).toContain("owner@example.com")
    expect(html).toContain("owner")
    expect(html).toContain("viewer")
    expect(html).toContain("Invite member")
  })
})
