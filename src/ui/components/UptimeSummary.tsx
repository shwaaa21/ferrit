import * as stylex from "@stylexjs/stylex"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.tsx"
import { tokens } from "../tokens.stylex.ts"

export interface UptimeSummaryProps {
  readonly windowLabel: string
  readonly total: number
  readonly uptimePct: number
  readonly p50LatencyMs?: number
  readonly p95LatencyMs?: number
}

const styles = stylex.create({
  title: {
    fontSize: 14,
    fontWeight: 500,
  },
  empty: {
    margin: 0,
    fontSize: 14,
    color: tokens.fgMuted,
  },
  pct: {
    fontSize: 24,
    fontWeight: 600,
    color: tokens.fg,
  },
  latency: {
    fontSize: 12,
    color: tokens.fgMuted,
  },
})

export function UptimeSummary({ windowLabel, total, uptimePct, p50LatencyMs, p95LatencyMs }: UptimeSummaryProps) {
  if (total === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle style={styles.title}>Uptime ({windowLabel})</CardTitle>
        </CardHeader>
        <CardContent>
          <p {...stylex.props(styles.empty)}>No data yet</p>
        </CardContent>
      </Card>
    )
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle style={styles.title}>Uptime ({windowLabel})</CardTitle>
      </CardHeader>
      <CardContent>
        <div {...stylex.props(styles.pct)}>{uptimePct.toFixed(1)}%</div>
        <div {...stylex.props(styles.latency)}>
          {p50LatencyMs !== undefined ? `p50 ${p50LatencyMs}ms` : "p50 —"}
          {" · "}
          {p95LatencyMs !== undefined ? `p95 ${p95LatencyMs}ms` : "p95 —"}
        </div>
      </CardContent>
    </Card>
  )
}
