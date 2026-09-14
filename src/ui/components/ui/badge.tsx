import * as React from "react"
import * as stylex from "@stylexjs/stylex"
import type { StyleXStyles } from "@stylexjs/stylex"
import { tokens } from "../../tokens.stylex.ts"

const styles = stylex.create({
  base: {
    display: "inline-flex",
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    paddingLeft: 10,
    paddingRight: 10,
    paddingTop: 2,
    paddingBottom: 2,
    fontSize: 12,
    fontWeight: 500,
    fontFamily: tokens.fontSans,
  },
  default: {
    backgroundColor: tokens.accent,
    color: "#fff",
  },
  up: {
    backgroundColor: tokens.statusUp,
    color: "#fff",
  },
  down: {
    backgroundColor: tokens.statusDown,
    color: "#fff",
  },
  paused: {
    borderColor: tokens.border,
    backgroundColor: tokens.bgSubtle,
    color: tokens.fgMuted,
  },
  pending: {
    backgroundColor: tokens.statusPending,
    color: "#fff",
  },
  outline: {
    borderColor: tokens.border,
    backgroundColor: "transparent",
    color: tokens.fgMuted,
  },
})

export type BadgeVariant = "default" | "up" | "down" | "paused" | "pending" | "outline"

const variantStyles: Record<BadgeVariant, StyleXStyles> = {
  default: styles.default,
  up: styles.up,
  down: styles.down,
  paused: styles.paused,
  pending: styles.pending,
  outline: styles.outline,
}

export interface BadgeProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "className" | "style"> {
  readonly variant?: BadgeVariant
  readonly style?: StyleXStyles
}

export function Badge({ variant = "default", style, ...props }: BadgeProps) {
  return <div {...stylex.props(styles.base, variantStyles[variant], style)} {...props} />
}
