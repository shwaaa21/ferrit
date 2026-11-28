import type { Html } from "@effect/ui/html"
import * as stylex from "@stylexjs/stylex"
import type { StyleXStyles } from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { Badge } from "./ui/badge.ts"
import type { MonitorStatus } from "../lib/monitorsView.ts"

const label: Record<MonitorStatus, string> = {
  up: "Up",
  down: "Down",
  paused: "Paused",
  pending: "Pending",
}

const styles = stylex.create({
  badge: { gap: 6, paddingLeft: 6 },
  dot: { width: 8, height: 8, borderRadius: 999 },
  dotUp: { backgroundColor: tokens.statusUp },
  dotDown: { backgroundColor: tokens.statusDown },
  dotPaused: { backgroundColor: tokens.statusPaused },
  dotPending: { backgroundColor: tokens.statusPending },
})

const dotStyles: Record<MonitorStatus, StyleXStyles> = {
  up: styles.dotUp,
  down: styles.dotDown,
  paused: styles.dotPaused,
  pending: styles.dotPending,
}

export const StatusBadge = <M>(h: Html.H<M>, status: MonitorStatus) =>
  Badge(h, status, styles.badge).children(
    sx(h.span, styles.dot, dotStyles[status]).attr("aria-hidden", "true"),
    label[status],
  )
