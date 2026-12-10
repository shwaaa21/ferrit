import type { Html } from "@effect/ui/html"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.ts"

export interface UptimeSummaryProps {
  readonly windowLabel: string
  readonly total: number
  readonly uptimePct: number
  readonly p50LatencyMs?: number | undefined
  readonly p95LatencyMs?: number | undefined
}

const styles = stylex.create({
  title: { fontSize: "0.875rem", fontWeight: 500 },
  empty: { margin: 0, fontSize: "0.875rem", color: tokens.fgMuted },
  pct: { fontSize: "1.5rem", fontWeight: 600, color: tokens.fg },
  latency: { fontSize: "0.75rem", color: tokens.fgMuted },
})

export const UptimeSummary = <M>(h: Html.H<M>, props: UptimeSummaryProps) => {
  const { windowLabel, total, uptimePct, p50LatencyMs, p95LatencyMs } = props
  if (total === 0) {
    return Card(h).children(
      CardHeader(h).children(CardTitle(h, styles.title).children(`Uptime (${windowLabel})`)),
      CardContent(h).children(sx(h.p, styles.empty).children("No data yet")),
    )
  }
  return Card(h).children(
    CardHeader(h).children(CardTitle(h, styles.title).children(`Uptime (${windowLabel})`)),
    CardContent(h).children(
      sx(h.div, styles.pct).children(`${uptimePct.toFixed(1)}%`),
      sx(h.div, styles.latency).children(
        `${p50LatencyMs !== undefined ? `p50 ${p50LatencyMs}ms` : "p50 —"} · ${p95LatencyMs !== undefined ? `p95 ${p95LatencyMs}ms` : "p95 —"}`,
      ),
    ),
  )
}
