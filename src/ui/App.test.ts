import { describe, expect, it } from "vitest"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { HtmlServer } from "@effect/ui/html"
import { Router } from "@effect/ui"
import { AppNavigation, AppRoute } from "./routes.ts"
import { AppMessage, AppNoDeps, SignOut } from "./App.ts"
import { Story } from "@effect/ui/testing"
import { LoadSidebarCollapsed, SaveSidebarCollapsed } from "./components/AppShell.ts"
import { Monitors, Session, TeamChecks, Teams } from "./api/queries.ts"

const testLayersWith = (teams: Layer.Layer<Teams>) =>
  Layer.mergeAll(
  Session.toLayer(() => Effect.succeed({ userName: "Ada", userEmail: "ada@example.com" })),
  teams,
  Monitors.toLayer(() =>
    Effect.succeed([
      { id: "m1", teamId: "t1", kind: "http" as const, name: "Alpha site", url: "https://alpha.example.com", status: "up" as const },
      { id: "m2", teamId: "t1", kind: "auto_test" as const, name: "Gamma site", url: "https://gamma.example.com", status: "down" as const },
    ])
  ),
  TeamChecks.toLayer(() => Effect.succeed([])),
  SignOut.layer,
  Layer.mergeAll(LoadSidebarCollapsed.layer, SaveSidebarCollapsed.layer).pipe(Layer.provide(KeyValueStore.layerMemory)),
  )

const TestLayers = testLayersWith(Teams.toLayer(() => Effect.succeed([{ id: "t1", name: "Alpha" }])))

// Renders the app as it ships, at a URL, with an in-memory Router.
const renderAt = async (url: string, session: { userName: string; userEmail: string } | null = { userName: "Ada", userEmail: "ada@example.com" }): Promise<string> => {
  const out = await Effect.runPromise(
    HtmlServer.renderToHtml(AppNoDeps, Router.props(AppRoute)).pipe(
      Effect.provide(Layer.mergeAll(TestLayers, Session.toLayer(() => Effect.succeed(session)), Router.memory({ routes: AppRoute, url }))),
    ),
  )
  return out.html
}

describe("App", () => {
  it("doesn't ask for teams while signed out, so a sign-in doesn't inherit an old 401", async () => {
    let teamLoads = 0
    const counting = testLayersWith(Teams.toLayer(() => Effect.sync(() => {
      teamLoads++
      return [{ id: "t1", name: "Alpha" }]
    })))
    const render = (session: { userName: string; userEmail: string } | null) =>
      Effect.runPromise(
        HtmlServer.renderToHtml(AppNoDeps, Router.props(AppRoute)).pipe(
          Effect.provide(Layer.mergeAll(counting, Session.toLayer(() => Effect.succeed(session)), Router.memory({ routes: AppRoute, url: "/" }))),
        ),
      )

    await render(null)
    expect(teamLoads).toBe(0)

    await render({ userName: "Ada", userEmail: "ada@example.com" })
    expect(teamLoads).toBeGreaterThan(0)
  })
  it("renders the authenticated app shell when session + teams resolve", async () => {
    const html = await renderAt("/")
    expect(html).toContain("Ferrit")
    expect(html).toContain("Alpha")
    expect(html).toContain("Ada")
    expect(html).toContain("New HTTP monitor")
    expect(html).toContain('aria-label="Breadcrumbs"')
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

  it("marks auto tests in the list, with kind tabs and links to create either kind", async () => {
    const html = await renderAt("/monitors")
    expect(html).toContain(">Auto test<")
    expect(html).toContain('href="/auto-tests/new"')
    expect(html).toContain('href="/monitors/new"')
    expect(html).toMatch(/data-tab="all"[^>]*aria-current="page"/)
    expect(html).toContain('href="/monitors?kind=auto_test"')
  })

  it("lists only the chosen kind on its tab", async () => {
    const html = await renderAt("/monitors?kind=http")
    expect(html).toContain("Alpha site")
    expect(html).not.toContain("Gamma site")
  })

  it("shows the HTTP monitor form on its own page", async () => {
    const html = await renderAt("/monitors/new")
    expect(html).toContain("New HTTP monitor")
    expect(html).toContain("Create monitor")
  })

  it("opens the new auto test page on Describe it, with the AI form", async () => {
    const html = await renderAt("/auto-tests/new")
    expect(html).toMatch(/data-tab="describe"[^>]*aria-current="page"/)
    expect(html).toContain("What should it check?")
    expect(html).toContain("Write it for me")
  })

  it("shows the new auto test page with a starter script on the Script tab", async () => {
    const html = await renderAt("/auto-tests/new?tab=script")
    expect(html).toContain("New auto test")
    expect(html).toContain('aria-label="Auto test script"')
    expect(html).toMatch(/data-tab="script"[^>]*aria-current="page"/)
    expect(html).toContain("Go to https://shop.example.com")
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*data-nav="monitors"|<a[^>]*data-nav="monitors"[^>]*aria-current="page"/)
  })

  it("shows the Teams page and the secrets section of Settings", async () => {
    expect(await renderAt("/teams")).toContain("Team members")
    const settings = await renderAt("/settings")
    expect(settings).toContain("Secrets")
    expect(settings).toContain("{{secret.NAME}}")
    expect(settings).toContain('href="/settings?tab=runner"')
    expect(await renderAt("/settings?tab=runner")).toContain("Test runner")
  })

  it("shows a not-found page for unknown paths", async () => {
    const html = await renderAt("/no/such/page")
    expect(html).toContain("Page not found")
    expect(html).not.toMatch(/aria-current="page"[^>]*data-nav/)
  })

  it("shows the playground to a signed-out visitor, outside the app shell", async () => {
    const html = await renderAt("/demo", null)
    expect(html).toContain('aria-label="Demo script"')
    expect(html).toContain("Create an account to run it")
    expect(html).not.toContain("Welcome back")
  })

  it("opens /signup on the sign-up form and /login on the log-in form", async () => {
    expect(await renderAt("/signup", null)).toContain("Create your account")
    expect(await renderAt("/login", null)).toContain("Welcome back")
  })

  it("leaves /login and /signup for the overview once there's a session", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const s = yield* Story.make(AppNoDeps, { route: AppRoute.Signup() })
      s.loaded("checks", [])
      s.loaded("session", { userName: "Ada", userEmail: "ada@example.com" })
      const toOverview = AppNavigation.Overview.replace()
      s.expectExact(toOverview).resolve(toOverview, "navigated")
      s.loaded("teams", [])
    }))))

  it("stays on any other page when the session arrives", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const s = yield* Story.make(AppNoDeps, { route: AppRoute.Demo() })
      s.loaded("checks", [])
      s.loaded("session", { userName: "Ada", userEmail: "ada@example.com" }).expectNone()
      s.loaded("teams", [])
      s.send(AppMessage.ChangedRoute({ route: AppRoute.Teams() })).expectNone()
    }))))
})
