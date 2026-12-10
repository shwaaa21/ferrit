import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { Button } from "../components/ui/button.ts"
import { Card } from "../components/ui/card.ts"
import { MonitorList, type MonitorListEmpty } from "../components/MonitorList.ts"
import type { MonitorListState } from "../components/MonitorList.ts"
import { Sparkline } from "../components/Sparkline.ts"
import { UptimeSummary } from "../components/UptimeSummary.ts"
import { queryMonitors } from "../lib/monitorsView.ts"
import type { MonitorStatus, MonitorViewItem } from "../lib/monitorsView.ts"
import { computeUptimeStats } from "../../domain/UptimeStats.ts"
import type { CheckSample } from "../../domain/UptimeStats.ts"
import { TeamOptionSchema } from "../lib/teams.ts"
import { MonitorStatusSchema } from "../api/queries.ts"
import { AppRoute, MonitorKindFilter, MonitorStatusFilter } from "../routes.ts"

export interface DashboardMonitor extends MonitorViewItem {
  readonly teamId: string
}

const DashboardMonitorSchemaFull = Schema.Struct({
  id: Schema.String,
  teamId: Schema.String,
  kind: Schema.optionalKey(Schema.Literals(["http", "auto_test"])),
  name: Schema.String,
  url: Schema.String,
  status: MonitorStatusSchema,
})

const CheckSampleSchema = Schema.Struct({
  success: Schema.Boolean,
  latencyMs: Schema.Number,
})

const STATUS_FILTERS: ReadonlyArray<MonitorStatusFilter> = MonitorStatusFilter.literals
const PAGE_SIZE = 10

const styles = stylex.create({
  sectionHead: { display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 16 },
  sectionTitle: { margin: 0, fontSize: "1rem", fontWeight: 600, letterSpacing: "-0.01em", color: tokens.fg },
  subtitle: { margin: 0, marginTop: 4, fontSize: "0.875rem", color: tokens.fgMuted },
  statsGrid: { marginTop: 24, display: "grid", gridTemplateColumns: "1fr", gap: 16, "@media (min-width: 640px)": { gridTemplateColumns: "1fr 1fr" } },
  checksCard: { padding: 16 },
  checksTitle: { fontSize: "0.875rem", fontWeight: 500, color: tokens.fg },
  checksBody: { marginTop: 8 },
  filters: { marginTop: 24, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 },
  filterButton: { textTransform: "capitalize" },
  list: { marginTop: 16 },
  pager: { marginTop: 16, display: "flex", alignItems: "center", gap: 8 },
  pageLabel: { fontSize: "0.875rem", color: tokens.fgMuted },
})

export const DashboardProps = Schema.Struct({
  teams: Schema.Array(TeamOptionSchema),
  currentTeamId: Schema.String,
  monitors: Schema.Array(DashboardMonitorSchemaFull),
  checks: Schema.Array(CheckSampleSchema),
  state: Schema.Literals(["loading", "error", "success"]),
  errorMessage: Schema.optionalKey(Schema.String),
  // The list's state comes from the URL (see `routes.ts`); this component
  // only asks the root to change it.
  query: Schema.String,
  status: MonitorStatusFilter,
  page: Schema.Number,
  /** Which kind the list shows (the page's tab); totals always count every kind. */
  kind: Schema.optionalKey(MonitorKindFilter),
})

export const DashboardMessage = UiSchema.TaggedEnum({
  SelectedStatusFilter: { status: MonitorStatusFilter },
  ClickedPreviousPage: {},
  ClickedNextPage: {},
  RequestedRetry: {},
})

export type DashboardMessage = typeof DashboardMessage.Type

export const DashboardEvents = UiSchema.TaggedEnum({
  RequestedRetry: {},
  RequestedStatusFilter: { status: MonitorStatusFilter },
  RequestedPage: { page: Schema.Number },
})

const NEW_HTTP = { label: "New HTTP monitor", href: AppRoute.NewMonitor.href() }
const NEW_AUTO_TEST = { label: "New auto test", href: AppRoute.NewAutoTest.href() }

/** What the list says when it shows nothing: no monitors, none of this kind, or no matches. */
const emptyState = (kind: "all" | "http" | "auto_test", teamTotal: number, kindTotal: number): MonitorListEmpty => {
  if (kindTotal > 0) {
    return { title: "No matching monitors", hint: "Try a different search or status." }
  }
  if (kind === "http" && teamTotal > 0) {
    return { title: "No HTTP monitors yet", hint: "An HTTP monitor checks that a page answers, on a schedule.", actions: [NEW_HTTP] }
  }
  if (kind === "auto_test" && teamTotal > 0) {
    return { title: "No auto tests yet", hint: "An auto test runs a real browser through a flow on your site, such as search and checkout.", actions: [NEW_AUTO_TEST] }
  }
  return {
    title: "No monitors yet",
    hint: "Check that a page answers, or test a whole flow in a real browser.",
    actions: kind === "auto_test" ? [NEW_AUTO_TEST, NEW_HTTP] : [NEW_HTTP, NEW_AUTO_TEST],
  }
}

export const Dashboard = Html.component({
  name: "Dashboard",
  props: DashboardProps,
  model: Schema.Struct({}),
  message: DashboardMessage,
  events: DashboardEvents,
}).make({
  init: () => ({}),
  update: {
    SelectedStatusFilter: ($, { status }) => $.emit(DashboardEvents.RequestedStatusFilter({ status })),
    ClickedPreviousPage: ($) => $.emit(DashboardEvents.RequestedPage({ page: Math.max(1, $.props.page - 1) })),
    ClickedNextPage: ($) => $.emit(DashboardEvents.RequestedPage({ page: $.props.page + 1 })),
    RequestedRetry: ($) => $.emit(DashboardEvents.RequestedRetry()),
  },
  view: (h) => {
    const { teams, currentTeamId, monitors, checks, state, errorMessage, query, status, page, kind = "all" } = h.props

    const currentTeam = teams.find((t) => t.id === currentTeamId)
    const teamMonitors = monitors.filter((m) => m.teamId === currentTeamId)
    const listed = kind === "all" ? teamMonitors : teamMonitors.filter((m) => (m.kind ?? "http") === kind)
    const result = queryMonitors(listed, {
      status,
      query,
      sortBy: "name",
      page,
      pageSize: PAGE_SIZE,
    })
    const effectivePage = Math.min(page, result.totalPages)
    const stats = computeUptimeStats(checks)
    const listState: MonitorListState = state

    return h.section.children(
      sx(h.div, styles.sectionHead).children(
        h.div.children(
          sx(h.h2, styles.sectionTitle).children("Overview"),
          sx(h.p, styles.subtitle).children(
            `${currentTeam !== undefined ? currentTeam.name : "Select a team"} — ${teamMonitors.length} of 50 monitors used`,
          ),
        ),
      ),
      sx(h.div, styles.statsGrid).children(
        UptimeSummary(h, {
          windowLabel: "7d",
          total: stats.total,
          uptimePct: stats.uptimePct,
          ...(stats.p50LatencyMs !== undefined ? { p50LatencyMs: stats.p50LatencyMs } : {}),
          ...(stats.p95LatencyMs !== undefined ? { p95LatencyMs: stats.p95LatencyMs } : {}),
        }),
        Card(h, styles.checksCard).children(
          sx(h.div, styles.checksTitle).children("Recent checks"),
          sx(h.div, styles.checksBody).children(Sparkline(h, checks)),
        ),
      ),
      sx(h.div, styles.filters).children(
        ...STATUS_FILTERS.map((s) =>
          Button(h, { variant: status === s ? "default" : "outline", size: "sm", style: styles.filterButton })
            .attr("aria-pressed", status === s ? "true" : "false")
            .on("click", DashboardMessage.SelectedStatusFilter({ status: s }))
            .children(s)
        ),
      ),
      sx(h.div, styles.list).children(
        MonitorList(h, {
          state: listState,
          monitors: result.items,
          statusFilter: "all",
          empty: emptyState(kind, teamMonitors.length, listed.length),
          hrefFor: (id) => AppRoute.Monitor.href({ params: { id } }),
          ...(errorMessage !== undefined ? { errorMessage } : {}),
          onRetry: () => DashboardMessage.RequestedRetry(),
        }),
      ),
      result.totalPages > 1
        ? sx(h.nav.attr("aria-label", "Monitor pages"), styles.pager).children(
          Button(h, { variant: "outline", size: "sm", disabled: effectivePage <= 1 })
            .on("click", DashboardMessage.ClickedPreviousPage()).children("Previous"),
          sx(h.span, styles.pageLabel).attr("aria-live", "polite").children(
            `Page ${result.page} of ${result.totalPages}`,
          ),
          Button(h, { variant: "outline", size: "sm", disabled: effectivePage >= result.totalPages })
            .on("click", DashboardMessage.ClickedNextPage()).children("Next"),
        )
        : null,
    )
  },
})

// keep types referenced
export type { MonitorStatus, CheckSample }
