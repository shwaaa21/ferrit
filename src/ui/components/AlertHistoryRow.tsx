import * as stylex from "@stylexjs/stylex"
import { formatAlertTime } from "../../lib/formatAlertTime.ts"
import { tokens } from "../tokens.stylex.ts"

export type AlertHistoryRowKind = "down" | "recovery"
export type AlertHistoryRowStatus = "sent" | "failed" | "throttled"

export interface AlertHistoryRowProps {
  readonly kind: AlertHistoryRowKind
  readonly status: AlertHistoryRowStatus
  readonly recipient: string
  readonly sentAt: string
}

const KIND_LABEL: Record<AlertHistoryRowKind, string> = {
  down: "Down",
  recovery: "Recovery",
}

const STATUS_LABEL: Record<AlertHistoryRowStatus, string> = {
  sent: "Sent",
  failed: "Failed",
  throttled: "Throttled",
}

const styles = stylex.create({
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    paddingLeft: 16,
    paddingRight: 16,
    paddingTop: 12,
    paddingBottom: 12,
  },
  main: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
  },
  kind: {
    fontSize: 14,
    fontWeight: 500,
    color: tokens.fg,
  },
  muted: {
    fontSize: 14,
    color: tokens.fgMuted,
  },
  meta: {
    display: "flex",
    alignItems: "center",
    gap: 12,
  },
  pill: {
    display: "inline-flex",
    alignItems: "center",
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    paddingLeft: 8,
    paddingRight: 8,
    paddingTop: 2,
    paddingBottom: 2,
    fontSize: 12,
    fontWeight: 500,
    color: tokens.fg,
  },
})

export function AlertHistoryRow({ kind, status, recipient, sentAt }: AlertHistoryRowProps) {
  return (
    <li {...stylex.props(styles.row)}>
      <div {...stylex.props(styles.main)}>
        <span {...stylex.props(styles.kind)}>{KIND_LABEL[kind]}</span>
        <span {...stylex.props(styles.muted)}>{recipient}</span>
      </div>
      <div {...stylex.props(styles.meta)}>
        <span {...stylex.props(styles.muted)}>
          <time dateTime={sentAt}>{formatAlertTime(sentAt)}</time>
        </span>
        <span {...stylex.props(styles.pill)}>{STATUS_LABEL[status]}</span>
      </div>
    </li>
  )
}
