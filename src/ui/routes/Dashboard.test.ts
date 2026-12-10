import { assert, describe, expect, it } from "vitest"
import { Html, HtmlServer } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect, Schema } from "effect"
import { Dashboard, DashboardEvents, DashboardMessage, type DashboardMonitor } from "./Dashboard.ts"

const render = async (props: {
  teams: ReadonlyArray<{ id: string; name: string }>
  currentTeamId: string
  monitors: ReadonlyArray<DashboardMonitor>
  checks?: ReadonlyArray<{ success: boolean; latencyMs: number }>
  state?: "loading" | "error" | "success"
  query?: string
  status?: "all" | "up" | "down" | "paused" | "pending"
  kind?: "all" | "http" | "auto_test"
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
            query: props.query ?? "",
            status: props.status ?? "all",
            page: 1,
            ...(props.kind !== undefined ? { kind: props.kind } : {}),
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
    expect(html).toContain("No monitors yet")
    expect(html).toContain('href="/monitors/new"')
    expect(html).toContain('href="/auto-tests/new"')
  })

  const autoTestOnly: ReadonlyArray<DashboardMonitor> = [
    { id: "m1", teamId: "t1", name: "Shop basket", url: "https://shop.example.com", status: "up", kind: "auto_test" },
  ]

  it("says when a kind's tab is empty, and links to create that kind", async () => {
    const html = await render({ teams: [{ id: "t1", name: "Alpha" }], currentTeamId: "t1", monitors: autoTestOnly, kind: "http" })
    expect(html).toContain("No HTTP monitors yet")
    expect(html).toContain('href="/monitors/new"')
    expect(html).not.toContain("No monitors yet")
    expect(html).not.toContain('href="/auto-tests/new"')
  })

  it("says when a search matches nothing, without offering to create", async () => {
    const html = await render({ teams: [{ id: "t1", name: "Alpha" }], currentTeamId: "t1", monitors: autoTestOnly, query: "nothing like this" })
    expect(html).toContain("No matching monitors")
    expect(html).not.toContain("No monitors yet")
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
      query: "gamma",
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

  it("filters monitors by the status from the URL", async () => {
    const html = await render({
      teams: [{ id: "t1", name: "Alpha" }],
      currentTeamId: "t1",
      monitors: [
        { id: "m1", teamId: "t1", name: "Alpha site", url: "https://alpha.example.com", status: "up" },
        { id: "m2", teamId: "t1", name: "Gamma site", url: "https://gamma.example.com", status: "down" },
      ],
      status: "down",
    })
    expect(html).toContain("Gamma site")
    expect(html).not.toContain("Alpha site")
  })

  it("links each monitor to its page", async () => {
    const html = await render({
      teams: [{ id: "t1", name: "Alpha" }],
      currentTeamId: "t1",
      monitors: [{ id: "m1", teamId: "t1", name: "Alpha site", url: "https://alpha.example.com", status: "up" }],
    })
    expect(html).toMatch(/<a[^>]*href="\/monitors\/m1"[^>]*>Alpha site</)
  })

  it("asks for a new filter or page instead of keeping its own", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const s = yield* Story.make(Dashboard, {
        teams: [{ id: "t1", name: "Alpha" }],
        currentTeamId: "t1",
        monitors: [],
        checks: [],
        state: "success",
        query: "",
        status: "all",
        page: 2,
      })
      s.send(DashboardMessage.SelectedStatusFilter({ status: "down" }))
      s.emitted(DashboardEvents.RequestedStatusFilter({ status: "down" }))
      s.send(DashboardMessage.ClickedNextPage())
      s.emitted(DashboardEvents.RequestedPage({ page: 3 }))
      s.send(DashboardMessage.ClickedPreviousPage())
      s.emitted(DashboardEvents.RequestedPage({ page: 1 }))
      assert.deepStrictEqual(s.model, {})
    }))))
})
