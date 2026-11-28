import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { Button } from "../components/ui/button.ts"
import { Card } from "../components/ui/card.ts"
import { MonitorList } from "../components/MonitorList.ts"
import type { MonitorListState } from "../components/MonitorList.ts"
import { Sparkline } from "../components/Sparkline.ts"
import { UptimeSummary } from "../components/UptimeSummary.ts"
import { queryMonitors } from "../lib/monitorsView.ts"
import type { MonitorStatus, MonitorViewItem } from "../lib/monitorsView.ts"
import { computeUptimeStats } from "../../domain/UptimeStats.ts"
import type { CheckSample } from "../../domain/UptimeStats.ts"
import { TeamOptionSchema } from "../lib/teams.ts"
import { MonitorStatusSchema } from "../api/queries.ts"

export interface DashboardMonitor extends MonitorViewItem {
  readonly teamId: string
}

const DashboardMonitorSchemaFull = Schema.Struct({
  id: Schema.String,
  teamId: Schema.String,
  name: Schema.String,
  url: Schema.String,
  status: MonitorStatusSchema,
})

const CheckSampleSchema = Schema.Struct({
  success: Schema.Boolean,
  latencyMs: Schema.Number,
})

const STATUS_FILTERS: ReadonlyArray<MonitorStatus | "all"> = ["all", "up", "down", "paused", "pending"]
const PAGE_SIZE = 10

const styles = stylex.create({
  sectionHead: { display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 16 },
  sectionTitle: { margin: 0, fontSize: 16, fontWeight: 600, letterSpacing: "-0.01em", color: tokens.fg },
  subtitle: { margin: 0, marginTop: 4, fontSize: 14, color: tokens.fgMuted },
  statsGrid: { marginTop: 24, display: "grid", gridTemplateColumns: "1fr", gap: 16, "@media (min-width: 640px)": { gridTemplateColumns: "1fr 1fr" } },
  checksCard: { padding: 16 },
  checksTitle: { fontSize: 14, fontWeight: 500, color: tokens.fg },
  checksBody: { marginTop: 8 },
  filters: { marginTop: 24, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 },
  filterButton: { textTransform: "capitalize" },
  list: { marginTop: 16 },
  pager: { marginTop: 16, display: "flex", alignItems: "center", gap: 8 },
  pageLabel: { fontSize: 14, color: tokens.fgMuted },
})

export const DashboardProps = Schema.Struct({
  teams: Schema.Array(TeamOptionSchema),
  currentTeamId: Schema.String,
  monitors: Schema.Array(DashboardMonitorSchemaFull),
  checks: Schema.Array(CheckSampleSchema),
  state: Schema.Literals(["loading", "error", "success"]),
  errorMessage: Schema.optionalKey(Schema.String),
  searchQuery: Schema.String,
})

export const DashboardMessage = UiSchema.TaggedEnum({
  SelectedStatusFilter: { status: Schema.Union([MonitorStatusSchema, Schema.Literal("all")]) },
  ClickedPreviousPage: {},
  ClickedNextPage: {},
  RequestedRetry: {},
})

export type DashboardMessage = typeof DashboardMessage.Type

export const DashboardEvents = UiSchema.TaggedEnum({
  RequestedRetry: {},
})

export const Dashboard = Html.component({
  name: "Dashboard",
  props: DashboardProps,
  model: Schema.Struct({ status: Schema.Union([MonitorStatusSchema, Schema.Literal("all")]), page: Schema.Number }),
  message: DashboardMessage,
  events: DashboardEvents,
}).make({
  init: () => ({ status: "all" as const, page: 1 }),
  update: {
    SelectedStatusFilter: ($, { status }) => $.evolve({ status, page: 1 }),
    ClickedPreviousPage: ($) => $.evolve({ page: Math.max(1, $.model.page - 1) }),
    ClickedNextPage: ($) => $.evolve({ page: $.model.page + 1 }),
    RequestedRetry: ($) => $.emit(DashboardEvents.RequestedRetry()),
  },
  view: (h, model) => {
    const { teams, currentTeamId, monitors, checks, state, errorMessage, searchQuery } = h.props
    const status = model.status

    const currentTeam = teams.find((t) => t.id === currentTeamId)
    const teamMonitors = monitors.filter((m) => m.teamId === currentTeamId)
    const result = queryMonitors(teamMonitors, {
      status,
      query: searchQuery,
      sortBy: "name",
      page: model.page,
      pageSize: PAGE_SIZE,
    })
    const effectivePage = Math.min(model.page, result.totalPages)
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
