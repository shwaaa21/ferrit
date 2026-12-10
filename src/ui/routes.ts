import { Route, Router } from "@effect/ui"
import { Effect, Schema } from "effect"

// Build every URL from these routes with `href`/`print`, never by hand.
// Kept apart from App.ts so pages can link without importing the root.

export const MonitorStatusFilter = Schema.Literals(["all", "up", "down", "paused", "pending"])
export type MonitorStatusFilter = typeof MonitorStatusFilter.Type

// The monitor list's state lives in the URL, so a link or reload shows the
// same view. Bad values (`?page=abc`) decode as the default and the Router
// drops them; defaults are left out of printed URLs.
const monitorListSearch = {
  q: Schema.optional(Schema.String),
  status: MonitorStatusFilter.pipe(Schema.withDecodingDefaultKey(Effect.succeed("all" as const))),
  page: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(1)),
  ),
}

export const AppRoute = Route.union({
  Overview: Route.make("/", { search: monitorListSearch }),
  Monitors: Route.make("/monitors", { search: monitorListSearch }),
  Monitor: Route.make("/monitors/:id", { params: { id: Schema.String } }),
  NewJourney: Route.make("/journeys/new"),
  Teams: Route.make("/teams"),
  Settings: Route.make("/settings"),
  NotFound: Route.make("/*"),
})

export type AppRoute = typeof AppRoute.Type

/** The routes with `push` / `replace` navigation commands, for any component. */
export const AppNavigation = Router.navigable(AppRoute)

/** The routes whose page shows the searchable monitor list. */
export const MonitorListRoute = AppRoute.subset(["Overview", "Monitors"])
export type MonitorListRoute = typeof MonitorListRoute.Type
