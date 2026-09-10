import { formatAlertTime } from "../../lib/formatAlertTime.ts"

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

export function AlertHistoryRow({ kind, status, recipient, sentAt }: AlertHistoryRowProps) {
  return (
    <li className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium">{KIND_LABEL[kind]}</span>
        <span className="text-sm text-muted-foreground">{recipient}</span>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-sm text-muted-foreground">
          <time dateTime={sentAt}>{formatAlertTime(sentAt)}</time>
        </span>
        <span className="inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium">
          {STATUS_LABEL[status]}
        </span>
      </div>
    </li>
  )
}