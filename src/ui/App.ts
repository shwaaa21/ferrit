import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Cause } from "effect"
import { Effect, Layer, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import * as stylex from "@stylexjs/stylex"
import { sx } from "./sx.ts"
import { tokens } from "./tokens.stylex.ts"
import { AppShell, LoadSidebarCollapsed, SaveSidebarCollapsed, navLabel, navSection, type AppNavId } from "./components/AppShell.ts"
import { PageHeader, SearchBox } from "./components/PageHeader.ts"
import { AuthPage } from "./components/AuthPage.ts"
import { CreateMonitorForm } from "./components/CreateMonitorForm.ts"
import { Card, CardDescription, CardHeader, CardTitle } from "./components/ui/card.ts"
import { Dashboard, type DashboardMonitor } from "./routes/Dashboard.ts"
import type { CheckSample } from "../domain/UptimeStats.ts"
import type { MonitorListState } from "./components/MonitorList.ts"
import { Monitors, Session, TeamChecks, Teams } from "./api/queries.ts"
import { authClient } from "./api/auth-client.ts"
import type { TeamOption } from "./lib/teams.ts"

const styles = stylex.create({
  narrow: { marginLeft: "auto", marginRight: "auto", maxWidth: 384, padding: 24 },
  muted: { margin: 0, fontSize: 14, color: tokens.fgMuted },
  error: { margin: 0, fontSize: 14, color: tokens.statusDown },
  retry: { backgroundColor: "transparent", borderWidth: 0, padding: 0, marginTop: 16, fontSize: 14, color: tokens.fg, textDecorationLine: "underline", cursor: "pointer" },
  createSection: { marginTop: 32, maxWidth: 384 },
  placeholder: { maxWidth: 560 },
})

export const AppMessage = UiSchema.TaggedEnum({
  RequestedTeamChange: { teamId: Schema.String },
  RequestedNavChange: { nav: Schema.Literals(["overview", "monitors", "teams", "settings"]) },
  RequestedQueryChange: { query: Schema.String },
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

// --- Component -------------------------------------------------------------

export type AppMessage = typeof AppMessage.Type

const activeTeamIdOf = (
  currentTeamId: string | null,
  teams: ReadonlyArray<TeamOption>,
): string | undefined => currentTeamId ?? teams[0]?.id

export const AppNoDeps = Html.component({
  name: "App",
  props: Schema.Struct({}),
  model: Schema.Struct({
    currentTeamId: Schema.NullOr(Schema.String),
    nav: Schema.Literals(["overview", "monitors", "teams", "settings"]),
    query: Schema.String,
  }),
  message: AppMessage,
  queries: {
    session: { query: Session, args: () => ({}) },
    teams: { query: Teams, args: () => ({}) },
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
  init: () => ({ currentTeamId: null, nav: "monitors" as AppNavId, query: "" }),
  update: {
    RequestedTeamChange: ($, { teamId }) => $.evolve({ currentTeamId: teamId }),
    RequestedNavChange: ($, { nav }) => $.evolve({ nav }),
    RequestedQueryChange: ($, { query }) => $.evolve({ query }),
    RequestedSignOut: ($) => $.run(SignOut.make()),
    SucceededSignOut: ($) => $.model,
    RequestedRetryMonitors: ($) => {
      const teamId = activeTeamIdOf($.model.currentTeamId, teamsValue($.queries.teams))
      return teamId === undefined ? $.model : $.run(RetryMonitors.make({ teamId }))
    },
    RequestedRetryTeams: ($) => $.run(RetryTeams.make()),
  },
  view: (h, model) => {
    const sessionResult = h.queries.session
    const teamsResult = h.queries.teams

    // --- session gate ------------------------------------------------------
    if (!AsyncResult.isSuccess(sessionResult)) {
      return sx(h.main, styles.narrow).children(sx(h.p, styles.muted).children("Loading…"))
    }
    const session = sessionResult.value
    if (session === null) {
      return AuthPage(h, { props: {} })
    }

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

    const showMonitors = model.nav === "overview" || model.nav === "monitors"

    return AppShell(h, {
      props: {
        teams,
        currentTeamId: activeTeamId,
        ...(session.userName !== undefined ? { userName: session.userName } : {}),
        ...(session.userEmail !== undefined ? { userEmail: session.userEmail } : {}),
        activeNav: model.nav,
      },
      onEmit: {
        RequestedTeamChange: ({ teamId }) => AppMessage.RequestedTeamChange({ teamId }),
        RequestedSignOut: () => AppMessage.RequestedSignOut(),
        RequestedNavChange: ({ nav }) => AppMessage.RequestedNavChange({ nav }),
      },
      slots: {
        content: [
          PageHeader(h, {
            section: navSection(model.nav),
            title: navLabel(model.nav),
            ...(showMonitors
              ? {
                actions: [SearchBox(h, {
                  label: "Search monitors",
                  placeholder: "Search monitors…",
                  value: model.query,
                  onInput: (query) => AppMessage.RequestedQueryChange({ query }),
                })],
              }
              : {}),
          }),
          showMonitors
            ? h.section.children(
              Dashboard(h, {
                props: {
                  teams,
                  currentTeamId: activeTeamId,
                  monitors,
                  checks,
                  state: monitorsState,
                  ...(monitorsError !== undefined ? { errorMessage: monitorsError } : {}),
                  searchQuery: model.query,
                },
                onEmit: { RequestedRetry: () => AppMessage.RequestedRetryMonitors() },
              }),
              sx(h.div, styles.createSection).children(
                CreateMonitorForm(h, { props: { teamId: activeTeamId } }),
              ),
            )
            : null,
          model.nav === "teams"
            ? Card(h, styles.placeholder).children(
              CardHeader(h).children(
                CardTitle(h).children("Team members"),
                CardDescription(h).children(
                  "Member invites are an open spec question (UQ-6). This page will list members and roles once the invite flow is decided.",
                ),
              ),
            )
            : null,
          model.nav === "settings"
            ? Card(h, styles.placeholder).children(
              CardHeader(h).children(
                CardTitle(h).children("Settings"),
                CardDescription(h).children("Team settings will live here. Nothing to configure yet."),
              ),
            )
            : null,
        ],
      },
    })
  },
})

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
