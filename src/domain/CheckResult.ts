import { Schema } from "effect"

export const CheckErrorKind = Schema.Literals(["Timeout", "DnsError", "NetworkError", "StatusMismatch", "AutoTestFailed"])
export type CheckErrorKind = typeof CheckErrorKind.Type

export class CheckResult extends Schema.Class<CheckResult>("CheckResult")({
  id: Schema.String,
  monitorId: Schema.String,
  checkedAt: Schema.DateTimeUtc,
  success: Schema.Boolean,
  statusCode: Schema.optional(Schema.Int),
  latencyMs: Schema.Int,
  errorTag: Schema.optional(CheckErrorKind),
  errorMessage: Schema.optional(Schema.String),
}) {}

/** Evaluates an HTTP status code against the monitor's expected status. Defaults to 2xx. */
export const isSuccessStatus = (statusCode: number, expectedStatus?: string | undefined): boolean => {
  const expected = (expectedStatus ?? "2xx").trim().toLowerCase()
  const exact = /^(\d{3})$/.exec(expected)
  if (exact !== null) {
    return statusCode === Number(exact[1])
  }
  const klass = /^([2-5])xx$/.exec(expected)
  if (klass !== null) {
    return Math.floor(statusCode / 100) === Number(klass[1])
  }
  return statusCode >= 200 && statusCode <= 299
}
