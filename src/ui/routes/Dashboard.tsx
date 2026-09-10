import { useState } from "react"
import { Activity, Plus } from "lucide-react"
import { Button } from "../components/ui/button.tsx"
import { MonitorList } from "../components/MonitorList.tsx"
import type { MonitorListState } from "../components/MonitorList.tsx"
import { Sparkline } from "../components/Sparkline.tsx"
import { TeamSwitcher } from "../components/TeamSwitcher.tsx"
import type { TeamOption } from "../components/TeamSwitcher.tsx"
import { UptimeSummary } from "../components/UptimeSummary.tsx"
import { computeUptimeStats } from "../../domain/UptimeStats.ts"
import type { CheckSample } from "../../domain/UptimeStats.ts"
import { queryMonitors } from "../lib/monitorsView.ts"
import type { MonitorStatus, MonitorViewItem } from "../lib/monitorsView.ts"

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
  readonly onTeamChange: (teamId: string) => void
}

const STATUS_FILTERS: ReadonlyArray<MonitorStatus | "all"> = ["all", "up", "down", "paused", "pending"]
const PAGE_SIZE = 10

export function Dashboard({
  teams,
  currentTeamId,
  monitors,
  checks,
  state,
  errorMessage,
  onRetry,
  onTeamChange,
}: DashboardProps) {
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState<MonitorStatus | "all">("all")
  const [page, setPage] = useState(1)

  const currentTeam = teams.find((t) => t.id === currentTeamId)
  const teamMonitors = monitors.filter((m) => m.teamId === currentTeamId)
  const result = queryMonitors(teamMonitors, { status, query: search, sortBy: "name", page, pageSize: PAGE_SIZE })
  const stats = computeUptimeStats(checks)

  return (
    <div className="min-h-screen bg-[var(--ferrit-bg)] text-[var(--ferrit-fg)]">
      <header className="sticky top-0 z-30 border-b border-[var(--ferrit-border)] bg-[var(--ferrit-bg)]/80 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-6 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-[var(--ferrit-radius-sm)] bg-[var(--ferrit-accent)] text-white">
              <Activity className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight">Ferrit</span>
          </div>
          <TeamSwitcher teams={teams} currentTeamId={currentTeamId} onChange={onTeamChange} />
        </div>
      </header>

      <main className="mx-auto max-w-[1200px] px-6 py-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Monitors</h1>
            <p className="mt-1 text-sm text-[var(--ferrit-fg-muted)]">
              {currentTeam !== undefined ? currentTeam.name : "Select a team"} — {teamMonitors.length} of 50 monitors used
            </p>
          </div>
          <Button>
            <Plus className="h-4 w-4" />
            Create monitor
          </Button>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <UptimeSummary
            windowLabel="7d"
            total={stats.total}
            uptimePct={stats.uptimePct}
            p50LatencyMs={stats.p50LatencyMs}
            p95LatencyMs={stats.p95LatencyMs}
          />
          <div className="rounded-lg border p-4">
            <div className="text-sm font-medium">Recent checks</div>
            <div className="mt-2">
              <Sparkline checks={checks} />
            </div>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <div className="relative">
            <label className="sr-only" htmlFor="monitor-search">
              Search monitors
            </label>
            <input
              id="monitor-search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              placeholder="Search name or URL…"
              className="h-9 w-[280px] max-w-full rounded-[var(--ferrit-radius-sm)] border border-[var(--ferrit-border)] bg-[var(--ferrit-bg)] px-3 text-sm placeholder:text-[var(--ferrit-fg-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--ferrit-accent)]"
            />
          </div>
          {STATUS_FILTERS.map((s) => (
            <Button
              key={s}
              variant={status === s ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setStatus(s)
                setPage(1)
              }}
              className="capitalize"
              aria-pressed={status === s}
            >
              {s}
            </Button>
          ))}
        </div>

        <div className="mt-4">
          <MonitorList
            state={state}
            monitors={result.items}
            statusFilter="all"
            errorMessage={errorMessage}
            onRetry={onRetry}
          />
        </div>

        {result.totalPages > 1 ? (
          <nav aria-label="Monitor pages" className="mt-4 flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <span className="text-sm text-muted-foreground" aria-live="polite">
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
      </main>
    </div>
  )
}
