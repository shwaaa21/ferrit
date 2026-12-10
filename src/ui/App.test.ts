import { describe, expect, it } from "vitest"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { HtmlServer } from "@effect/ui/html"
import { Router } from "@effect/ui"
import { AppRoute } from "./routes.ts"
import { AppNoDeps, SignOut } from "./App.ts"
import { LoadSidebarCollapsed, SaveSidebarCollapsed } from "./components/AppShell.ts"
import { Monitors, Session, TeamChecks, Teams } from "./api/queries.ts"

const TestLayers = Layer.mergeAll(
  Session.toLayer(() => Effect.succeed({ userName: "Ada", userEmail: "ada@example.com" })),
  Teams.toLayer(() => Effect.succeed([{ id: "t1", name: "Alpha" }])),
  Monitors.toLayer(() =>
    Effect.succeed([
      { id: "m1", teamId: "t1", kind: "http" as const, name: "Alpha site", url: "https://alpha.example.com", status: "up" as const },
      { id: "m2", teamId: "t1", kind: "journey" as const, name: "Gamma site", url: "https://gamma.example.com", status: "down" as const },
    ])
  ),
  TeamChecks.toLayer(() => Effect.succeed([])),
  SignOut.layer,
  Layer.mergeAll(LoadSidebarCollapsed.layer, SaveSidebarCollapsed.layer).pipe(Layer.provide(KeyValueStore.layerMemory)),
)

// Renders the app as it ships, at a URL, with an in-memory Router.
const renderAt = async (url: string): Promise<string> => {
  const out = await Effect.runPromise(
    HtmlServer.renderToHtml(AppNoDeps, Router.props(AppRoute)).pipe(
      Effect.provide(Layer.mergeAll(TestLayers, Router.memory({ routes: AppRoute, url }))),
    ),
  )
  return out.html
}

describe("App", () => {
  it("renders the authenticated app shell when session + teams resolve", async () => {
    const html = await renderAt("/")
    expect(html).toContain("Ferrit")
    expect(html).toContain("Alpha")
    expect(html).toContain("Ada")
    expect(html).toContain("Create monitor")
    expect(html).toContain('aria-label="Breadcrumb"')
    expect(html).toContain('aria-label="Search monitors"')
  })

  it("renders sidebar items as links to their routes", async () => {
    const html = await renderAt("/")
    for (const href of ["/", "/monitors", "/teams", "/settings"]) {
      expect(html).toContain(`href="${href}"`)
    }
  })

  it("applies the list search from the URL", async () => {
    const html = await renderAt("/monitors?q=gamma")
    expect(html).toContain('value="gamma"')
    expect(html).toContain("Gamma site")
    expect(html).not.toContain("Alpha site")
  })

  it("applies the status filter from the URL", async () => {
    const html = await renderAt("/monitors?status=up")
    expect(html).toContain("Alpha site")
    expect(html).not.toContain("Gamma site")
  })

  it("shows a monitor's page under the Monitors nav item", async () => {
    const html = await renderAt("/monitors/m2")
    expect(html).toContain("All monitors")
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*data-nav="monitors"|<a[^>]*data-nav="monitors"[^>]*aria-current="page"/)
  })

  it("marks journey monitors in the list and links to a new journey", async () => {
    const html = await renderAt("/monitors")
    expect(html).toContain(">Journey<")
    expect(html).toContain('href="/journeys/new"')
  })

  it("shows the new-journey page with a starter script", async () => {
    const html = await renderAt("/journeys/new")
    expect(html).toContain("New journey")
    expect(html).toContain('aria-label="Journey script"')
    expect(html).toContain("Go to https://shop.example.com")
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*data-nav="monitors"|<a[^>]*data-nav="monitors"[^>]*aria-current="page"/)
  })

  it("shows the Teams page and the secrets section of Settings", async () => {
    expect(await renderAt("/teams")).toContain("Team members")
    const settings = await renderAt("/settings")
    expect(settings).toContain("Secrets")
    expect(settings).toContain("{{secret.NAME}}")
  })

  it("shows a not-found page for unknown paths", async () => {
    const html = await renderAt("/no/such/page")
    expect(html).toContain("Page not found")
    expect(html).not.toMatch(/aria-current="page"[^>]*data-nav/)
  })
})
