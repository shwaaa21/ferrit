import { StatusBadge } from "./StatusBadge.tsx"
import { Card, CardContent } from "./ui/card.tsx"
import { Button } from "./ui/button.tsx"
import type { MonitorStatus, MonitorViewItem } from "../lib/monitorsView.ts"

export type MonitorListState = "loading" | "error" | "success"

export interface MonitorListProps {
  readonly state: MonitorListState
  readonly monitors: ReadonlyArray<MonitorViewItem>
  readonly statusFilter?: MonitorStatus | "all"
  readonly errorMessage?: string
  readonly onRetry: () => void
}

export function MonitorList({
  state,
  monitors,
  statusFilter = "all",
  errorMessage,
  onRetry,
}: MonitorListProps) {
  if (state === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading monitors">
        <p className="sr-only">Loading monitors</p>
        <Card aria-hidden="true">
          <CardContent className="p-6">
            <div className="animate-pulse space-y-3">
              <div className="h-4 w-1/3 rounded bg-muted" />
              <div className="h-4 w-full rounded bg-muted" />
              <div className="h-4 w-full rounded bg-muted" />
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (state === "error") {
    return (
      <Card role="alert">
        <CardContent className="flex items-start gap-3 p-6">
          <div className="flex-1">
            <div className="text-sm font-medium">Failed to load monitors</div>
            {errorMessage !== undefined ? (
              <div className="text-sm text-muted-foreground">{errorMessage}</div>
            ) : null}
          </div>
          <Button size="sm" variant="outline" onClick={onRetry}>
            Retry
          </Button>
        </CardContent>
      </Card>
    )
  }

  const visible = statusFilter === "all" ? monitors : monitors.filter((m) => m.status === statusFilter)

  if (visible.length === 0) {
    return (
      <Card className="border-dashed">
        <CardContent className="flex flex-col items-center gap-3 p-10 text-center">
          <div className="text-sm font-medium">No monitors yet</div>
          <div className="max-w-sm text-sm text-muted-foreground">
            Create your first monitor to start tracking uptime.
          </div>
          <Button>Create monitor</Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className="overflow-hidden p-0">
      <ul className="divide-y">
        {visible.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-4 px-6 py-3">
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{m.name}</div>
              <div className="truncate font-mono text-xs text-muted-foreground">{m.url}</div>
            </div>
            <StatusBadge status={m.status} />
          </li>
        ))}
      </ul>
    </Card>
  )
}
