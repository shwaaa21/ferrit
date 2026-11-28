import { describe, expect, it } from "vitest"
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { Dashboard, type DashboardMonitor } from "./Dashboard.ts"

const render = async (props: {
  teams: ReadonlyArray<{ id: string; name: string }>
  currentTeamId: string
  monitors: ReadonlyArray<DashboardMonitor>
  checks?: ReadonlyArray<{ success: boolean; latencyMs: number }>
  state?: "loading" | "error" | "success"
  searchQuery?: string
}): Promise<string> => {
  const Wrapper = Html.component({ name: "W", model: Schema.Struct({}), message: Schema.Never })
    .make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        Dashboard(h, {
          props: {
            teams: props.teams,
            currentTeamId: props.currentTeamId,
            monitors: props.monitors,
            checks: props.checks ?? [],
            state: props.state ?? "success",
            searchQuery: props.searchQuery ?? "",
          },
        }),
    })
  const out = await Effect.runPromise(HtmlServer.renderToHtml(Wrapper, {}))
  return out.html
}

describe("Dashboard", () => {
  it("shows empty state scoped to the current team", async () => {
    const html = await render({ teams: [{ id: "t1", name: "Alpha" }], currentTeamId: "t1", monitors: [] })
    expect(html).toContain("Alpha")
    expect(html).toContain("Create your first monitor")
  })

  it("shows only the current team's monitors", async () => {
    const html = await render({
      teams: [{ id: "t1", name: "Alpha" }, { id: "t2", name: "Beta" }],
      currentTeamId: "t1",
      monitors: [
        { id: "m1", teamId: "t1", name: "Alpha site", url: "https://alpha.example.com", status: "up" },
        { id: "m2", teamId: "t2", name: "Beta site", url: "https://beta.example.com", status: "up" },
      ],
    })
    expect(html).toContain("Alpha site")
    expect(html).not.toContain("Beta site")
  })

  it("filters monitors by the lifted search query", async () => {
    const html = await render({
      teams: [{ id: "t1", name: "Alpha" }],
      currentTeamId: "t1",
      monitors: [
        { id: "m1", teamId: "t1", name: "Alpha site", url: "https://alpha.example.com", status: "up" },
        { id: "m2", teamId: "t1", name: "Gamma site", url: "https://gamma.example.com", status: "up" },
      ],
      searchQuery: "gamma",
    })
    expect(html).toContain("Gamma site")
    expect(html).not.toContain("Alpha site")
  })

  it("renders no app chrome", async () => {
    const html = await render({ teams: [{ id: "t1", name: "Alpha" }], currentTeamId: "t1", monitors: [] })
    expect(html).not.toContain("<header")
    expect(html).not.toContain("<aside")
    expect(html).not.toContain('aria-label="Team"')
  })
})
