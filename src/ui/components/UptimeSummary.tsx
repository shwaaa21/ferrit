import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.tsx"

export interface UptimeSummaryProps {
  readonly windowLabel: string
  readonly total: number
  readonly uptimePct: number
  readonly p50LatencyMs?: number
  readonly p95LatencyMs?: number
}

export function UptimeSummary({ windowLabel, total, uptimePct, p50LatencyMs, p95LatencyMs }: UptimeSummaryProps) {
  if (total === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">Uptime ({windowLabel})</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">No data yet</p>
        </CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-medium">Uptime ({windowLabel})</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold">{uptimePct.toFixed(1)}%</div>
        <div className="text-xs text-muted-foreground">
          {p50LatencyMs !== undefined ? `p50 ${p50LatencyMs}ms` : "p50 —"}
          {" · "}
          {p95LatencyMs !== undefined ? `p95 ${p95LatencyMs}ms` : "p95 —"}
        </div>
      </CardContent>
    </Card>
  )
}
