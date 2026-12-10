import type { Html } from "@effect/ui/html"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { formatAlertTime } from "../../lib/formatAlertTime.ts"

export type AlertHistoryRowKind = "down" | "recovery"
export type AlertHistoryRowStatus = "sent" | "failed" | "throttled"

export interface AlertHistoryRowProps {
  readonly kind: AlertHistoryRowKind
  readonly status: AlertHistoryRowStatus
  readonly recipient: string
  readonly sentAt: string
}

const KIND_LABEL: Record<AlertHistoryRowKind, string> = { down: "Down", recovery: "Recovery" }
const STATUS_LABEL: Record<AlertHistoryRowStatus, string> = { sent: "Sent", failed: "Failed", throttled: "Throttled" }

const styles = stylex.create({
  row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, paddingLeft: 16, paddingRight: 16, paddingTop: 12, paddingBottom: 12 },
  main: { display: "flex", flexDirection: "column", gap: 2 },
  kind: { fontSize: "0.875rem", fontWeight: 500, color: tokens.fg },
  muted: { fontSize: "0.875rem", color: tokens.fgMuted },
  meta: { display: "flex", alignItems: "center", gap: 12 },
  pill: { display: "inline-flex", alignItems: "center", borderRadius: 6, borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, paddingLeft: 8, paddingRight: 8, paddingTop: 2, paddingBottom: 2, fontSize: "0.75rem", fontWeight: 500, color: tokens.fg },
})

export const AlertHistoryRow = <M>(h: Html.H<M>, props: AlertHistoryRowProps) => {
  const { kind, status, recipient, sentAt } = props
  return sx(h.li, styles.row).children(
    sx(h.div, styles.main).children(
      sx(h.span, styles.kind).children(KIND_LABEL[kind]),
      sx(h.span, styles.muted).children(recipient),
    ),
    sx(h.div, styles.meta).children(
      sx(h.span, styles.muted).children(h.time.attr("datetime", sentAt).children(formatAlertTime(sentAt))),
      sx(h.span, styles.pill).children(STATUS_LABEL[status]),
    ),
  )
}
