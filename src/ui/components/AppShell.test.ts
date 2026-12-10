import { assert, describe, expect, it } from "vitest"
import { Component } from "@effect/ui"
import { HtmlCommand } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect, Layer } from "effect"
import { KeyValueStore } from "effect/persistence"
import { renderSlotted } from "../testing.ts"
import { AppShell, AppShellMessage, LoadSidebarCollapsed, SaveSidebarCollapsed, navSection, type AppNavId } from "./AppShell.ts"

const teams = [{ id: "t1", name: "Alpha" }]

const AppShellInMemory = Component.provide(AppShell, [
  Layer.mergeAll(LoadSidebarCollapsed.layer, SaveSidebarCollapsed.layer).pipe(Layer.provide(KeyValueStore.layerMemory)),
])

const renderShell = (opts: {
  activeNav?: AppNavId
  userName?: string
  userEmail?: string
} = {}) =>
  renderSlotted(
    AppShellInMemory as never,
    {
      teams,
      currentTeamId: "t1",
      activeNav: opts.activeNav ?? "monitors",
      ...(opts.userName !== undefined ? { userName: opts.userName } : {}),
      ...(opts.userEmail !== undefined ? { userEmail: opts.userEmail } : {}),
    },
    (h) => ({ content: h.p.children("page content") }),
  )

// Story.make is scoped; its end check runs when the scope closes.
const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

const props = { teams, currentTeamId: "t1", activeNav: "monitors" as const }

describe("AppShell", () => {
  it("renders brand, grouped sidebar nav, team switcher, user, and page content", async () => {
    const html = await renderShell({ userName: "Ada Lovelace", userEmail: "ada@example.com" })
    for (const text of ["Ferrit", "Monitoring", "Workspace", "Overview", "Monitors", "Teams", "Settings", "Alpha", "Ada Lovelace", "ada@example.com", "Sign out", "page content"]) {
      expect(html).toContain(text)
    }
    expect(html).toContain(">AL<")
    expect(html).not.toContain("<h1")
  })

  it("marks only the active nav item with aria-current", async () => {
    const html = await renderShell({ activeNav: "teams" })
    const currentMatches = html.match(/aria-current="page"/g) ?? []
    expect(currentMatches).toHaveLength(1)
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*>.*?Teams/s)
  })

  it("hides the mobile drawer by default and exposes a menu toggle", async () => {
    const html = await renderShell()
    expect(html).toContain('aria-label="Open menu"')
    expect(html).toContain('aria-expanded="false"')
  })

  it("omits the user footer when no user is given", async () => {
    expect(await renderShell()).not.toContain("Sign out")
  })

  it("renders nav items as links carrying their nav id", async () => {
    const html = await renderShell()
    for (const id of ["overview", "monitors", "teams", "settings"]) {
      expect(html).toContain(`data-nav="${id}"`)
    }
  })

  it("renders expanded by default with a collapse handle and the team select", async () => {
    const html = await renderShell({ userName: "Ada" })
    expect(html).toContain('data-collapsed="false"')
    expect(html).toContain('aria-label="Collapse sidebar"')
    expect(html).toContain('aria-label="Team"')
  })

  it("names the section each nav item sits in", () => {
    expect(navSection("monitors")).toBe("Monitoring")
    expect(navSection("settings")).toBe("Workspace")
  })
})

describe("AppShell collapse", () => {
  story("restores the saved state on load without animating", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AppShell, props)
      s.resolve(LoadSidebarCollapsed, AppShellMessage.CompletedLoadSidebarCollapsed({ collapsed: true }))
      assert.isTrue(s.model.collapsed)
      assert.isFalse(s.model.animate)
    }))

  story("toggling collapses with animation and saves the new state", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AppShell, props)
      s.resolve(LoadSidebarCollapsed, AppShellMessage.CompletedLoadSidebarCollapsed({ collapsed: false }))
      s.send(AppShellMessage.ClickedToggleCollapsed()).expectExact(SaveSidebarCollapsed)
      assert.deepStrictEqual(s.pending[0]?.command.args, { collapsed: true })
      assert.isTrue(s.model.collapsed)
      assert.isTrue(s.model.animate)
      s.resolve(SaveSidebarCollapsed, Component.noop)
    }))

  story("Escape closes the mobile drawer, moving focus in and back out", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AppShell, props)
      s.resolve(LoadSidebarCollapsed, AppShellMessage.CompletedLoadSidebarCollapsed({ collapsed: false }))
      s.send(AppShellMessage.ClickedToggleMenu())
      assert.isTrue(s.model.menuOpen)
      s.resolve(HtmlCommand.Focus, { found: true })
      s.send(AppShellMessage.PressedEscape())
      assert.isFalse(s.model.menuOpen)
      s.resolve(HtmlCommand.Focus, { found: true })
    }))
})
