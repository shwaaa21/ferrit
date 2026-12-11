import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Cause } from "effect"
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import * as stylex from "@stylexjs/stylex"
import { sx } from "./sx.ts"
import { tokens } from "./tokens.stylex.ts"
import { AppShell, LoadSidebarCollapsed, SaveSidebarCollapsed, navIdOf, navLabel, navSection } from "./components/AppShell.ts"
import { PageHeader, SearchBox } from "./components/PageHeader.ts"
import { AuthPage } from "./components/AuthPage.ts"
import { CreateMonitorForm } from "./components/CreateMonitorForm.ts"
import { Card, CardDescription, CardHeader, CardTitle } from "./components/ui/card.ts"
import { Dashboard, type DashboardMonitor } from "./routes/Dashboard.ts"
import { DemoPage, demoShopUrl } from "./routes/DemoPage.ts"
import { MonitorPage } from "./routes/MonitorPage.ts"
import { NewAutoTestPage } from "./routes/NewAutoTestPage.ts"
import { SecretsSettings } from "./components/autotest/SecretsSettings.ts"
import { RunnerSettings } from "./components/autotest/RunnerSettings.ts"
import { AiSettings } from "./components/autotest/AiSettings.ts"
import { PageTabs } from "./components/ui/tabs.ts"
import { AppRoute, MonitorStatusFilter, type MonitorKindFilter, type MonitorListRoute } from "./routes.ts"
import type { CheckSample } from "../domain/UptimeStats.ts"
import type { MonitorListState } from "./components/MonitorList.ts"
import { Monitors, Session, TeamChecks, Teams } from "./api/queries.ts"
import { authClient } from "./api/auth-client.ts"
import type { TeamOption } from "./lib/teams.ts"

const styles = stylex.create({
  narrow: { marginLeft: "auto", marginRight: "auto", maxWidth: 384, padding: 24 },
  muted: { margin: 0, fontSize: "0.875rem", color: tokens.fgMuted },
  error: { margin: 0, fontSize: "0.875rem", color: tokens.dangerText },
  retry: { backgroundColor: "transparent", borderWidth: 0, padding: 0, marginTop: 16, fontSize: "0.875rem", color: tokens.fg, textDecorationLine: "underline", cursor: "pointer" },
  createSection: { maxWidth: 480 },
  placeholder: { maxWidth: 560 },
  secondaryLink: {
    flexShrink: 0,
    display: "inline-flex",
    alignItems: "center",
    minHeight: 36,
    paddingLeft: 14,
    paddingRight: 14,
    borderRadius: tokens.radiusSm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    color: tokens.fg,
    fontSize: "0.875rem",
    fontWeight: 500,
    textDecoration: "none",
    whiteSpace: "nowrap",
  },
  newAutoTest: {
    flexShrink: 0,
    display: "inline-flex",
    alignItems: "center",
    minHeight: 36,
    paddingLeft: 14,
    paddingRight: 14,
    borderRadius: tokens.radiusSm,
    backgroundColor: { default: tokens.accentSolid, ":hover": tokens.accentSolidHover },
    color: tokens.accentFg,
    fontSize: "0.875rem",
    fontWeight: 600,
    textDecoration: "none",
    whiteSpace: "nowrap",
  },
})

// The root wraps the routes with `navigable` for `push`/`replace`.
const AppNavigation = Router.navigable(AppRoute)

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedBackToOverview: {},
  RequestedTeamChange: { teamId: Schema.String },
  RequestedQueryChange: { query: Schema.String },
  RequestedStatusFilter: { status: MonitorStatusFilter },
  RequestedPage: { page: Schema.Number },
  RequestedSignOut: {},
  SucceededSignOut: {},
  RequestedRetryMonitors: {},
  RequestedRetryTeams: {},
})


// --- SignOut command -------------------------------------------------------

export class SignOut extends Command.Service<SignOut>()("SignOut", {
  success: UiSchema.TaggedEnum({ SucceededSignOut: {} }),
}) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: async () => {
        await authClient.signOut()
        return AppMessage.SucceededSignOut()
      },
      catch: () => AppMessage.SucceededSignOut(),
    }).pipe(
      Effect.orElseSucceed(() => AppMessage.SucceededSignOut()),
      Effect.tap(() => Session.invalidate()),
    )
  )
}

// --- Retry command ---------------------------------------------------------

export const RetryTeams = Command.make("RetryTeams", {}, () => Teams.invalidate().pipe(Effect.as(Component.noop)))

export const RetryMonitors = Command.make(
  "RetryMonitors",
  { args: { teamId: Schema.String } },
  ({ teamId }) => Monitors.invalidate({ teamId }).pipe(Effect.as(Component.noop)),
)

/** Re-reads the session. A sign-in whose run couldn't be kept lands on the playground with the sign-in page gone, so the app refreshes it. */
export const ReloadSession = Command.make("ReloadSession", {}, () => Session.invalidate().pipe(Effect.as(Component.noop)))

// --- Component -------------------------------------------------------------

export type AppMessage = typeof AppMessage.Type

const activeTeamIdOf = (
  currentTeamId: string | null,
  teams: ReadonlyArray<TeamOption>,
): string | undefined => currentTeamId ?? teams[0]?.id

/** The claim token in the URL of /signup or /login, when there is one. */
const authClaim = (route: AppRoute): { claimToken?: string } =>
  (route._tag === "Signup" || route._tag === "Login") && route.search.claim !== undefined
    ? { claimToken: route.search.claim }
    : {}

export const AppNoDeps = Html.component({
  name: "App",
  // The first route arrives as a prop (`Router.props`), later ones through
  // the Router subscription, so every navigation is in the message log.
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({
    route: AppRoute,
    currentTeamId: Schema.NullOr(Schema.String),
  }),
  message: AppMessage,
  queries: {
    session: { query: Session, args: () => ({}) },
    // Teams need a session. Asking while signed out only earns a 401, and
    // that failure would still be on screen after the visitor signs in.
    teams: {
      query: Teams,
      args: ({ queries }) =>
        AsyncResult.isSuccess(queries.session) && queries.session.value !== null ? {} : undefined,
    },
    monitors: {
      query: Monitors,
      args: ({ model, queries }) => {
        const teamId = activeTeamIdOf(model.currentTeamId, teamsValue(queries.teams))
        return teamId === undefined ? undefined : { teamId }
      },
    },
    checks: {
      query: TeamChecks,
      args: ({ queries }) => {
        const monitors = monitorsValue(queries.monitors)
        return { ids: monitors.map((m) => m.id) }
      },
    },
  },
}).make({
  init: ($) => ({ route: $.props.route, currentTeamId: null }),
  update: {
    ChangedRoute: ($, { route }) =>
      route._tag === "Demo" && route.search.kept !== undefined
        ? $.evolve({ route }).run(ReloadSession.make())
        : $.evolve({ route }),
    ClickedBackToOverview: ($) => $.run(AppNavigation.Overview.push().pipe(Command.asNoop)),
    RequestedTeamChange: ($, { teamId }) => $.evolve({ currentTeamId: teamId }),
    // The URL is the only copy of the list's search, filter and page. Typing
    // and filtering replace the history entry; a new page pushes one. A new
    // search or filter goes back to page 1 (`undefined` resets to default).
    RequestedQueryChange: ($, { query }) => {
      const patch = patchListSearch($.model.route, { q: query === "" ? undefined : query, page: undefined }, "replace")
      return patch === undefined ? $.model : $.run(patch)
    },
    RequestedStatusFilter: ($, { status }) => {
      const patch = patchListSearch($.model.route, { status, page: undefined }, "replace")
      return patch === undefined ? $.model : $.run(patch)
    },
    RequestedPage: ($, { page }) => {
      const patch = patchListSearch($.model.route, { page }, "push")
      return patch === undefined ? $.model : $.run(patch)
    },
    RequestedSignOut: ($) => $.run(SignOut.make()),
    SucceededSignOut: ($) => $.model,
    RequestedRetryMonitors: ($) => {
      const teamId = activeTeamIdOf($.model.currentTeamId, teamsValue($.queries.teams))
      return teamId === undefined ? $.model : $.run(RetryMonitors.make({ teamId }))
    },
    RequestedRetryTeams: ($) => $.run(RetryTeams.make()),
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  // The Router announces each page by its title, so every route sets one.
  head: ({ model }) => [Head.title(`${pageTitle(model.route)} · Ferrit`)],
  view: (h, model) => {
    const sessionResult = h.queries.session

    // The playground is public, and sits outside the app shell: visitors see it
    // before signing up, and signed-in users can still open it.
    if (model.route._tag === "Demo") {
      const signedIn = AsyncResult.isSuccess(sessionResult) && sessionResult.value !== null
      return DemoPage(h, {
        props: {
          shopUrl: demoShopUrl(),
          ...(signedIn ? { signedIn } : {}),
          ...(model.route.search.kept !== undefined ? { keepProblem: model.route.search.kept } : {}),
        },
      })
    }

    // --- session gate ------------------------------------------------------
    if (!AsyncResult.isSuccess(sessionResult)) {
      return sx(h.main, styles.narrow).children(sx(h.p, styles.muted).children("Loading…"))
    }
    const session = sessionResult.value
    if (session === null) {
      return AuthPage(h, {
        props: {
          ...(model.route._tag === "Signup" ? { initialView: "signup" as const } : {}),
          // /login and /signup have nothing to show once signed in.
          ...(model.route._tag === "Signup" || model.route._tag === "Login" ? { openOverviewAfter: true } : {}),
          ...authClaim(model.route),
        },
      })
    }

    const teamsResult = h.queries.teams
    const teams = teamsValue(teamsResult)
    const teamsState = asyncState(teamsResult)

    // --- teams gate --------------------------------------------------------
    if (teamsState === "loading") {
      return sx(h.main, styles.narrow).children(sx(h.p, styles.muted).children("Loading teams…"))
    }
    const activeTeamId = activeTeamIdOf(model.currentTeamId, teams)
    if (teamsState === "error" || teams.length === 0 || activeTeamId === undefined) {
      return sx(h.main, styles.narrow).children(
        sx(h.p.attr("role", "alert"), styles.error).children(teamsError(teamsResult) ?? "No teams found for this account yet."),
        sx(h.button.attr("type", "button"), styles.retry).on("click", AppMessage.RequestedRetryTeams()).children("Retry"),
      )
    }

    // --- monitors ----------------------------------------------------------
    const monitorsResult = h.queries.monitors
    const monitors = monitorsValue(monitorsResult)
    const monitorsState = asyncState(monitorsResult)
    const monitorsError = errorMessage(monitorsResult)
    const checks = checksValue(h.queries.checks)

    const route = model.route
    const navId = navIdOf(route)

    const monitorListPage = (route: MonitorListRoute) => {
      const nav = navIdOf(route) ?? "overview"
      return [
        PageHeader(h, {
          section: navSection(nav),
          title: navLabel(nav),
          actions: [
            SearchBox(h, {
              label: "Search monitors",
              placeholder: "Search monitors…",
              value: route.search.q ?? "",
              onInput: (query) => AppMessage.RequestedQueryChange({ query }),
            }),
            sx(h.a.attr("href", AppRoute.NewMonitor.href()), styles.secondaryLink).children("New HTTP monitor"),
            sx(h.a.attr("href", AppRoute.NewAutoTest.href()), styles.newAutoTest).children("New auto test"),
          ],
        }),
        PageTabs(h, {
          label: "Monitor kinds",
          active: route.search.kind,
          tabs: ([["all", "All"], ["auto_test", "Auto tests"], ["http", "HTTP"]] as const).map(([kind, label]) => ({
            id: kind,
            label,
            href: listHref(route, kind),
            badge: String(kind === "all" ? teamMonitors.length : teamMonitors.filter((m) => m.kind === kind).length),
          })),
        }),
        h.section.children(
          Dashboard(h, {
            props: {
              teams,
              currentTeamId: activeTeamId,
              monitors,
              checks,
              state: monitorsState,
              ...(monitorsError !== undefined ? { errorMessage: monitorsError } : {}),
              query: route.search.q ?? "",
              status: route.search.status,
              page: route.search.page,
              kind: route.search.kind,
            },
            onEmit: {
              RequestedRetry: () => AppMessage.RequestedRetryMonitors(),
              RequestedStatusFilter: ({ status }) => AppMessage.RequestedStatusFilter({ status }),
              RequestedPage: ({ page }) => AppMessage.RequestedPage({ page }),
            },
          }),
        ),
      ]
    }

    const teamMonitors = monitors.filter((m) => m.teamId === activeTeamId)
    /** The same list with another kind tab: keeps the search and filter, back to page 1. */
    const listHref = (route: MonitorListRoute, kind: MonitorKindFilter): string => {
      const search = { ...route.search, kind, page: 1 }
      return route._tag === "Overview" ? AppRoute.Overview.href({ search }) : AppRoute.Monitors.href({ search })
    }

    return AppShell(h, {
      props: {
        teams,
        currentTeamId: activeTeamId,
        ...(session.userName !== undefined ? { userName: session.userName } : {}),
        ...(session.userEmail !== undefined ? { userEmail: session.userEmail } : {}),
        ...(navId !== undefined ? { activeNav: navId } : {}),
      },
      onEmit: {
        RequestedTeamChange: ({ teamId }) => AppMessage.RequestedTeamChange({ teamId }),
        RequestedSignOut: () => AppMessage.RequestedSignOut(),
      },
      slots: {
        // Key each page by its path so a new path mounts a fresh page; the
        // list's search changes update the page in place.
        content: sx(h.div.key(AppRoute.printPath(route)), null).children(AppRoute.match(route, {
          Overview: (route) => monitorListPage(route),
          Monitors: (route) => monitorListPage(route),
          Demo: () => [
            PageHeader(h, { section: "Ferrit", title: "Playground" }),
            sx(h.p, styles.muted).children(
              "The playground is available without an account. Open it from ",
              sx(h.a.attr("href", AppRoute.Demo.href()), styles.secondaryLink).children("/demo"),
              ".",
            ),
          ],
          Login: () => alreadySignedIn(h),
          Signup: () => alreadySignedIn(h),
          Monitor: (route) => [
            MonitorPage(h, {
              props: {
                id: route.params.id,
                teamId: activeTeamId,
                tab: route.search.tab,
                ...(route.search.check === undefined ? {} : { checkId: route.search.check }),
              },
            }),
          ],
          NewMonitor: () => [
            PageHeader(h, { section: navSection("monitors"), title: "New HTTP monitor" }),
            sx(h.div, styles.createSection).children(CreateMonitorForm(h, { props: { teamId: activeTeamId } })),
          ],
          NewAutoTest: (route) => [
            PageHeader(h, { section: navSection("monitors"), title: "New auto test" }),
            NewAutoTestPage(h, { props: { teamId: activeTeamId, tab: route.search.tab } }),
          ],
          Teams: () => [
            PageHeader(h, { section: navSection("teams"), title: navLabel("teams") }),
            Card(h, styles.placeholder).children(
              CardHeader(h).children(
                CardTitle(h).children("Team members"),
                CardDescription(h).children(
                  "Member invites are an open spec question (UQ-6). This page will list members and roles once the invite flow is decided.",
                ),
              ),
            ),
          ],
          Settings: (route) => [
            PageHeader(h, { section: navSection("settings"), title: navLabel("settings") }),
            PageTabs(h, {
              label: "Settings sections",
              active: route.search.tab,
              tabs: [
                { id: "secrets", label: "Secrets", href: AppRoute.Settings.href({ search: { tab: "secrets" } }) },
                { id: "ai", label: "AI", href: AppRoute.Settings.href({ search: { tab: "ai" } }) },
                { id: "runner", label: "Test runner", href: AppRoute.Settings.href({ search: { tab: "runner" } }) },
              ],
            }),
            route.search.tab === "runner"
              ? RunnerSettings(h, { props: {} })
              : route.search.tab === "ai"
              ? AiSettings(h, { props: { teamId: activeTeamId } })
              : SecretsSettings(h, { props: { teamId: activeTeamId } }),
          ],
          NotFound: () => [
            PageHeader(h, { section: "Ferrit", title: "Page not found" }),
            sx(h.p, styles.muted).children("There's nothing at this address."),
            sx(h.button.attr("type", "button"), styles.retry).on("click", AppMessage.ClickedBackToOverview()).children("Back to overview"),
          ],
        })),
      },
    })
  },
})

// --- routing helpers -------------------------------------------------------

type ListSearchPatch = {
  readonly q?: string | undefined
  readonly status?: MonitorStatusFilter | undefined
  readonly page?: number | undefined
}

/** A command that writes part of the list's search, or undefined off the list routes. */
const patchListSearch = (route: AppRoute, patch: ListSearchPatch, history: "push" | "replace") =>
  route._tag === "Overview" || route._tag === "Monitors"
    ? Router.patchSearch(AppRoute, route, patch, history === "push" ? { history, scroll: true } : { history })
      .pipe(Command.asNoop)
    : undefined

const pageTitle = (route: AppRoute): string =>
  AppRoute.match(route, {
    Overview: () => "Overview",
    Monitors: () => "Monitors",
    Demo: () => "Playground",
    Login: () => "Log in",
    Signup: () => "Create account",
    Monitor: () => "Monitor",
    NewMonitor: () => "New HTTP monitor",
    NewAutoTest: () => "New auto test",
    Teams: () => "Teams",
    Settings: () => "Settings",
    NotFound: () => "Page not found",
  })

/** Signed-in visitors who open /login or /signup are sent back into the app. */
const alreadySignedIn = <M>(h: Html.H<M>) => [
  PageHeader(h, { section: "Ferrit", title: "You're already signed in" }),
  sx(h.p, styles.muted).children(
    "Open ",
    sx(h.a.attr("href", AppRoute.Overview.href()), styles.secondaryLink).children("your monitors"),
    " to keep going.",
  ),
]

// --- query result helpers --------------------------------------------------

const teamsValue = (result: AsyncResult.AsyncResult<ReadonlyArray<TeamOption>, unknown>): ReadonlyArray<TeamOption> =>
  AsyncResult.isSuccess(result) ? result.value : []

const monitorsValue = (result: AsyncResult.AsyncResult<ReadonlyArray<DashboardMonitor>, unknown>): ReadonlyArray<DashboardMonitor> =>
  AsyncResult.isSuccess(result) ? result.value : []

const checksValue = (result: AsyncResult.AsyncResult<ReadonlyArray<CheckSample>, unknown>): ReadonlyArray<CheckSample> =>
  AsyncResult.isSuccess(result) ? result.value : []

const asyncState = (result: AsyncResult.AsyncResult<unknown, unknown>): MonitorListState => {
  if (AsyncResult.isSuccess(result)) return "success"
  if (result._tag === "Failure") return "error"
  return "loading"
}

const errorMessage = (result: AsyncResult.AsyncResult<unknown, unknown>): string | undefined => {
  if (result._tag !== "Failure") return undefined
  const error = Cause.findErrorOption(result.cause)
  if (error._tag === "None") return undefined
  const e = error.value
  if (typeof e === "object" && e !== null && "message" in e && typeof (e as { message?: unknown }).message === "string") {
    return (e as { message: string }).message
  }
  return undefined
}

const teamsError = (result: AsyncResult.AsyncResult<unknown, unknown>): string | undefined => errorMessage(result)

// The collapsed-sidebar preference lives in localStorage.
const SidebarPrefsLayer = Layer.mergeAll(LoadSidebarCollapsed.layer, SaveSidebarCollapsed.layer).pipe(
  Layer.provide(KeyValueStore.layerStorage(() => localStorage)),
)

export const App = Component.provide(AppNoDeps, [SignOut.layer, Monitors.layer, Teams.layer, Session.layer, TeamChecks.layer, SidebarPrefsLayer])
