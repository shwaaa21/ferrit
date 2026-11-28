import { describe, expect, it } from "vitest"
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { MonitorList } from "./MonitorList.ts"
import type { MonitorViewItem } from "../lib/monitorsView.ts"

const item = (id: string, name: string, status: MonitorViewItem["status"]): MonitorViewItem => ({
  id, name, url: `https://${id}.example.com`, status,
})

const render = async (props: Parameters<typeof MonitorList>[1]): Promise<string> => {
  const Wrapper = Html.component({ name: "W", model: Schema.Struct({}), message: Schema.Never })
    .make({ init: () => ({}), update: ($) => $.model, view: (h) => MonitorList(h, props as never) })
  const out = await Effect.runPromise(HtmlServer.renderToHtml(Wrapper, {}))
  return out.html
}

describe("MonitorList", () => {
  it("shows empty state when no monitors", async () => {
    expect(await render({ state: "success", monitors: [] })).toContain("Create your first monitor")
  })

  it("shows skeleton while loading monitors", async () => {
    const html = await render({ state: "loading", monitors: [] })
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain("Loading monitors")
  })

  it("shows error alert when list fails with RepositoryError", async () => {
    const html = await render({ state: "error", monitors: [], errorMessage: "RepositoryError" })
    expect(html).toContain("Failed to load monitors")
    expect(html).toContain("RepositoryError")
    expect(html).toContain("Retry")
  })

  it("filters monitors by status", async () => {
    const html = await render({ state: "success", monitors: [item("1", "Down site", "down"), item("2", "Up site", "up")], statusFilter: "down" })
    expect(html).toContain("Down site")
    expect(html).not.toContain("Up site")
  })

  it("shows retry affordance even without a typed message", async () => {
    const html = await render({ state: "error", monitors: [] })
    expect(html).toContain("Retry")
    expect(html).toContain('role="alert"')
  })
})
