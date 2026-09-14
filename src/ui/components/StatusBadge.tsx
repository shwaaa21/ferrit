import * as stylex from "@stylexjs/stylex"
import type { StyleXStyles } from "@stylexjs/stylex"
import { Badge } from "./ui/badge.tsx"
import { tokens } from "../tokens.stylex.ts"

type Status = "up" | "down" | "paused" | "pending"

const label: Record<Status, string> = {
  up: "Up",
  down: "Down",
  paused: "Paused",
  pending: "Pending",
}

const styles = stylex.create({
  badge: {
    gap: 6,
    paddingLeft: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 999,
  },
  dotUp: {
    backgroundColor: tokens.statusUp,
  },
  dotDown: {
    backgroundColor: tokens.statusDown,
  },
  dotPaused: {
    backgroundColor: tokens.statusPaused,
  },
  dotPending: {
    backgroundColor: tokens.statusPending,
  },
})

const dotStyles: Record<Status, StyleXStyles> = {
  up: styles.dotUp,
  down: styles.dotDown,
  paused: styles.dotPaused,
  pending: styles.dotPending,
}

export function StatusBadge({ status }: { status: Status }) {
  return (
    <Badge variant={status} style={styles.badge}>
      <span {...stylex.props(styles.dot, dotStyles[status])} aria-hidden />
      {label[status]}
    </Badge>
  )
}
