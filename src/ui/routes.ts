import { Route, Router } from "@effect/ui"
import { Effect, Schema } from "effect"

// Build every URL from these routes with `href`/`print`, never by hand.
// Kept apart from App.ts so pages can link without importing the root.

export const MonitorStatusFilter = Schema.Literals(["all", "up", "down", "paused", "pending"])
export type MonitorStatusFilter = typeof MonitorStatusFilter.Type

/** The monitor list's tabs. */
export const MonitorKindFilter = Schema.Literals(["all", "auto_test", "http"])
export type MonitorKindFilter = typeof MonitorKindFilter.Type

/** A monitor page's tabs. HTTP monitors have no Script tab; "runs" is labelled Checks for them. */
export const MonitorTab = Schema.Literals(["overview", "runs", "script", "settings"])
export type MonitorTab = typeof MonitorTab.Type

export const NewAutoTestTab = Schema.Literals(["describe", "record", "script", "settings"])
export type NewAutoTestTab = typeof NewAutoTestTab.Type

export const SettingsTab = Schema.Literals(["secrets", "delivery", "ai", "runner"])
export type SettingsTab = typeof SettingsTab.Type

// Tabs live in the URL like the list's filters: a tab can be linked to, Back
// returns to the previous one, and pages are keyed by path, so switching tabs
// keeps a page's unsaved edits. A bad or missing tab decodes as the first one.
const tab = <S extends Schema.Literals<ReadonlyArray<string>>>(literals: S, first: S["Type"]) =>
  literals.pipe(Schema.withDecodingDefaultKey(Effect.succeed(first)))

// The monitor list's state lives in the URL, so a link or reload shows the
// same view. Bad values (`?page=abc`) decode as the default and the Router
// drops them; defaults are left out of printed URLs.
const monitorListSearch = {
  q: Schema.optional(Schema.String),
  status: MonitorStatusFilter.pipe(Schema.withDecodingDefaultKey(Effect.succeed("all" as const))),
  page: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(1)),
  ),
  kind: tab(MonitorKindFilter, "all"),
}

export const AppRoute = Route.union({
  Overview: Route.make("/", { search: monitorListSearch }),
  Monitors: Route.make("/monitors", { search: monitorListSearch }),
  // The public playground: no account needed, and nothing runs on the server.
  Demo: Route.make("/demo"),
  // Linked from the playground; signed-in visitors are sent on to the overview.
  Login: Route.make("/login"),
  Signup: Route.make("/signup"),
  // Before /monitors/:id, so "new" isn't read as a monitor id.
  NewMonitor: Route.make("/monitors/new"),
  Monitor: Route.make("/monitors/:id", {
    params: { id: Schema.String },
    search: { tab: tab(MonitorTab, "overview"), check: Schema.optional(Schema.String) },
  }),
  NewAutoTest: Route.make("/auto-tests/new", { search: { tab: tab(NewAutoTestTab, "describe") } }),
  Teams: Route.make("/teams"),
  Settings: Route.make("/settings", { search: { tab: tab(SettingsTab, "secrets") } }),
  NotFound: Route.make("/*"),
})

export type AppRoute = typeof AppRoute.Type

/** The routes with `push` / `replace` navigation commands, for any component. */
export const AppNavigation = Router.navigable(AppRoute)

/** The routes whose page shows the searchable monitor list. */
export const MonitorListRoute = AppRoute.subset(["Overview", "Monitors"])
export type MonitorListRoute = typeof MonitorListRoute.Type
