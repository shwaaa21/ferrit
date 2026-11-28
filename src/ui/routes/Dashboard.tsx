import { useEffect, useState } from "react"
import * as stylex from "@stylexjs/stylex"
import { Button } from "../components/ui/button.tsx"
import { Card } from "../components/ui/card.tsx"
import { MonitorList } from "../components/MonitorList.tsx"
import type { MonitorListState } from "../components/MonitorList.tsx"
import { Sparkline } from "../components/Sparkline.tsx"
import type { TeamOption } from "../components/TeamSwitcher.tsx"
import { UptimeSummary } from "../components/UptimeSummary.tsx"
import { computeUptimeStats } from "../../domain/UptimeStats.ts"
import type { CheckSample } from "../../domain/UptimeStats.ts"
import { queryMonitors } from "../lib/monitorsView.ts"
import type { MonitorStatus, MonitorViewItem } from "../lib/monitorsView.ts"
import { tokens } from "../tokens.stylex.ts"

export interface DashboardMonitor extends MonitorViewItem {
  readonly teamId: string
}

export interface DashboardProps {
  readonly teams: ReadonlyArray<TeamOption>
  readonly currentTeamId: string
  readonly monitors: ReadonlyArray<DashboardMonitor>
  readonly checks: ReadonlyArray<CheckSample>
  readonly state: MonitorListState
  readonly errorMessage?: string
  readonly onRetry: () => void
  /** Global search text, controlled by the parent (header search box). */
  readonly searchQuery: string
}

const STATUS_FILTERS: ReadonlyArray<MonitorStatus | "all"> = ["all", "up", "down", "paused", "pending"]
const PAGE_SIZE = 10

const styles = stylex.create({
  sectionHead: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 16,
  },
  sectionTitle: {
    margin: 0,
    fontSize: 16,
    fontWeight: 600,
    letterSpacing: "-0.01em",
    color: tokens.fg,
  },
  subtitle: {
    margin: 0,
    marginTop: 4,
    fontSize: 14,
    color: tokens.fgMuted,
  },
  statsGrid: {
    marginTop: 24,
    display: "grid",
    gridTemplateColumns: "1fr",
    gap: 16,
    "@media (min-width: 640px)": {
      gridTemplateColumns: "1fr 1fr",
    },
  },
  checksCard: {
    padding: 16,
  },
  checksTitle: {
    fontSize: 14,
    fontWeight: 500,
    color: tokens.fg,
  },
  checksBody: {
    marginTop: 8,
  },
  filters: {
    marginTop: 24,
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  filterButton: {
    textTransform: "capitalize",
  },
  list: {
    marginTop: 16,
  },
  pager: {
    marginTop: 16,
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  pageLabel: {
    fontSize: 14,
    color: tokens.fgMuted,
  },
})

export function Dashboard({
  teams,
  currentTeamId,
  monitors,
  checks,
  state,
  errorMessage,
  onRetry,
  searchQuery,
}: DashboardProps) {
  const [status, setStatus] = useState<MonitorStatus | "all">("all")
  const [page, setPage] = useState(1)

  // The search box lives in the app header; reset to page one when it changes.
  useEffect(() => {
    setPage(1)
  }, [searchQuery])

  const currentTeam = teams.find((t) => t.id === currentTeamId)
  const teamMonitors = monitors.filter((m) => m.teamId === currentTeamId)
  const result = queryMonitors(teamMonitors, { status, query: searchQuery, sortBy: "name", page, pageSize: PAGE_SIZE })
  const stats = computeUptimeStats(checks)

  return (
    <>
      <div {...stylex.props(styles.sectionHead)}>
        <div>
          <h2 {...stylex.props(styles.sectionTitle)}>Overview</h2>
          <p {...stylex.props(styles.subtitle)}>
            {currentTeam !== undefined ? currentTeam.name : "Select a team"} — {teamMonitors.length} of 50 monitors used
          </p>
        </div>
      </div>

      <div {...stylex.props(styles.statsGrid)}>
          <UptimeSummary
            windowLabel="7d"
            total={stats.total}
            uptimePct={stats.uptimePct}
            p50LatencyMs={stats.p50LatencyMs}
            p95LatencyMs={stats.p95LatencyMs}
          />
          <Card style={styles.checksCard}>
            <div {...stylex.props(styles.checksTitle)}>Recent checks</div>
            <div {...stylex.props(styles.checksBody)}>
              <Sparkline checks={checks} />
            </div>
          </Card>
        </div>

        <div {...stylex.props(styles.filters)}>
          {STATUS_FILTERS.map((s) => (
            <Button
              key={s}
              variant={status === s ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setStatus(s)
                setPage(1)
              }}
              style={styles.filterButton}
              aria-pressed={status === s}
            >
              {s}
            </Button>
          ))}
        </div>

        <div {...stylex.props(styles.list)}>
          <MonitorList
            state={state}
            monitors={result.items}
            statusFilter="all"
            errorMessage={errorMessage}
            onRetry={onRetry}
          />
        </div>

        {result.totalPages > 1 ? (
          <nav aria-label="Monitor pages" {...stylex.props(styles.pager)}>
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <span {...stylex.props(styles.pageLabel)} aria-live="polite">
              Page {result.page} of {result.totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= result.totalPages}
              onClick={() => setPage((p) => Math.min(result.totalPages, p + 1))}
            >
              Next
            </Button>
          </nav>
        ) : null}
    </>
  )
}
