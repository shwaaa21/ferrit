import { Effect, Schema } from "effect"
import { ValidationError } from "./errors.ts"

export const MAX_ALERT_RECIPIENTS = 5

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export class AlertChannel extends Schema.Class<AlertChannel>("AlertChannel")({
  id: Schema.String,
  monitorId: Schema.String,
  email: Schema.String,
  createdAt: Schema.DateTimeUtc,
}) {}

export const validateAlertRecipients = (
  emails: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<string>, ValidationError> =>
  Effect.gen(function*() {
    const normalized = emails.map((email) => email.trim().toLowerCase())
    const seen = new Set<string>()
    const unique: Array<string> = []
    for (const email of normalized) {
      if (email.length === 0) {
        return yield* new ValidationError({ field: "emails", message: "Alert recipients cannot be empty" })
      }
      if (!EMAIL_PATTERN.test(email)) {
        return yield* new ValidationError({ field: "emails", message: `Invalid email: ${email}` })
      }
      if (!seen.has(email)) {
        seen.add(email)
        unique.push(email)
      }
    }
    if (unique.length === 0) {
      return yield* new ValidationError({ field: "emails", message: "At least one alert recipient is required" })
    }
    if (unique.length > MAX_ALERT_RECIPIENTS) {
      return yield* new ValidationError({
        field: "emails",
        message: `At most ${MAX_ALERT_RECIPIENTS} alert recipients allowed`,
      })
    }
    return unique
  })