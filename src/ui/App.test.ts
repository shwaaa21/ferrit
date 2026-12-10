import { describe, expect, it } from "vitest"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { HtmlServer } from "@effect/ui/html"
import { AppNoDeps, SignOut } from "./App.ts"
import { LoadSidebarCollapsed, SaveSidebarCollapsed } from "./components/AppShell.ts"
import { Monitors, Session, TeamChecks, Teams } from "./api/queries.ts"

const TestLayers = Layer.mergeAll(
  Session.toLayer(() => Effect.succeed({ userName: "Ada", userEmail: "ada@example.com" })),
  Teams.toLayer(() => Effect.succeed([{ id: "t1", name: "Alpha" }])),
  Monitors.toLayer(() => Effect.succeed([])),
  TeamChecks.toLayer(() => Effect.succeed([])),
  SignOut.layer,
  Layer.mergeAll(LoadSidebarCollapsed.layer, SaveSidebarCollapsed.layer).pipe(Layer.provide(KeyValueStore.layerMemory)),
)

describe("App", () => {
  it("renders the authenticated app shell when session + teams resolve", async () => {
    const out = await Effect.runPromise(
      HtmlServer.renderToHtml(AppNoDeps, {}).pipe(Effect.provide(TestLayers)) as Effect.Effect<{ html: string }>,
    )
    expect(out.html).toContain("Ferrit")
    expect(out.html).toContain("Alpha")
    expect(out.html).toContain("Ada")
    expect(out.html).toContain("Create monitor")
    expect(out.html).toContain('aria-label="Breadcrumb"')
    expect(out.html).toContain('aria-label="Search monitors"')
  })
})
