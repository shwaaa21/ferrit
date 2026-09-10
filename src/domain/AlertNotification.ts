import { Schema } from "effect"

export const AlertKind = Schema.Literals(["down", "recovery"])
export type AlertKind = typeof AlertKind.Type

export const AlertStatus = Schema.Literals(["sent", "failed", "throttled"])
export type AlertStatus = typeof AlertStatus.Type

export class AlertNotification extends Schema.Class<AlertNotification>("AlertNotification")({
  id: Schema.String,
  monitorId: Schema.String,
  kind: AlertKind,
  recipient: Schema.String,
  status: AlertStatus,
  sentAt: Schema.DateTimeUtc,
  error: Schema.optional(Schema.String),
}) {}