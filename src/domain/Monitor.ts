import { DateTime, Effect, Schema } from "effect"
import { ValidationError } from "./errors.ts"

export const IntervalMinutes = Schema.Literals([1, 5, 15, 30, 60])
export type IntervalMinutes = typeof IntervalMinutes.Type

export class Monitor extends Schema.Class<Monitor>("Monitor")({
  id: Schema.String,
  teamId: Schema.String,
  createdByUserId: Schema.String,
  name: Schema.String,
  url: Schema.String,
  intervalMinutes: IntervalMinutes,
  timeoutMs: Schema.Int,
  expectedStatus: Schema.optional(Schema.String),
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  paused: Schema.Boolean,
  lastCheckAt: Schema.optional(Schema.DateTimeUtc),
  lastStatus: Schema.optional(Schema.Literals(["up", "down"])),
  nextCheckAt: Schema.DateTimeUtc,
  deletedAt: Schema.optional(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}

export interface MakeMonitorInput {
  readonly id: string
  readonly teamId: string
  readonly createdByUserId: string
  readonly name: string
  readonly url: string
  readonly intervalMinutes: number
  readonly timeoutMs: number
  readonly expectedStatus?: string | undefined
  readonly headers?: Readonly<Record<string, string>> | undefined
  readonly paused: boolean
  readonly lastCheckAt?: DateTime.Utc | undefined
  readonly lastStatus?: "up" | "down" | undefined
  readonly createdAt: DateTime.Utc
  readonly updatedAt: DateTime.Utc
}

const VALID_INTERVALS: ReadonlyArray<number> = [1, 5, 15, 30, 60]

const fail = (field: string, message: string): Effect.Effect<never, ValidationError> =>
  Effect.fail(
    new ValidationError({ field, message }),
  )

const FORBIDDEN_HEADERS: ReadonlySet<string> = new Set([
  "host",
  "content-length",
  "connection",
  "transfer-encoding",
])

const SENSITIVE_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "cookie",
  "x-api-key",
])

const HEADER_KEY_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

const MAX_HEADERS = 10
const MAX_HEADER_VALUE_BYTES = 1024
const MAX_HEADERS_TOTAL_BYTES = 4096

export const isSensitiveHeader = (key: string): boolean =>
  SENSITIVE_HEADERS.has(key.toLowerCase())

export const redactHeaders = (
  headers: Readonly<Record<string, string>>,
): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    out[key] = isSensitiveHeader(key) ? "[REDACTED]" : value
  }
  return out
}

export const toSafeJSON = (monitor: Monitor): Record<string, unknown> => ({
  id: monitor.id,
  teamId: monitor.teamId,
  createdByUserId: monitor.createdByUserId,
  name: monitor.name,
  url: monitor.url,
  intervalMinutes: monitor.intervalMinutes,
  timeoutMs: monitor.timeoutMs,
  ...(monitor.expectedStatus !== undefined ? { expectedStatus: monitor.expectedStatus } : {}),
  ...(monitor.headers !== undefined ? { headers: redactHeaders(monitor.headers) } : {}),
  paused: monitor.paused,
  ...(monitor.lastCheckAt !== undefined ? { lastCheckAt: monitor.lastCheckAt } : {}),
  ...(monitor.lastStatus !== undefined ? { lastStatus: monitor.lastStatus } : {}),
  nextCheckAt: monitor.nextCheckAt,
  ...(monitor.deletedAt !== undefined ? { deletedAt: monitor.deletedAt } : {}),
  createdAt: monitor.createdAt,
  updatedAt: monitor.updatedAt,
})

export const validateHeaders = (
  headers: Readonly<Record<string, string>>,
): Effect.Effect<Record<string, string>, ValidationError> =>
  Effect.gen(function*() {
    const entries = Object.entries(headers)
    if (entries.length > MAX_HEADERS) {
      return yield* fail("headers", `At most ${MAX_HEADERS} headers allowed`)
    }
    let total = 0
    for (const [key, value] of entries) {
      if (!HEADER_KEY_PATTERN.test(key)) {
        return yield* fail("headers", `Invalid header name: ${key}`)
      }
      if (typeof value !== "string" || value.length > MAX_HEADER_VALUE_BYTES) {
        return yield* fail("headers", `Header value for ${key} must be a string of at most 1KB`)
      }
      if (FORBIDDEN_HEADERS.has(key.toLowerCase())) {
        return yield* fail("headers", `Forbidden header: ${key}`)
      }
      total += key.length + value.length
    }
    if (total > MAX_HEADERS_TOTAL_BYTES) {
      return yield* fail("headers", "Headers exceed 4KB total size")
    }
    return { ...headers }
  })

export const computeNextCheckAt = (
  base: DateTime.Utc,
  intervalMinutes: number,
): DateTime.Utc => DateTime.add(base, { minutes: intervalMinutes })

const validateUrl = (url: string): Effect.Effect<string, ValidationError> => {
  const trimmed = url.trim()
  if (trimmed.length === 0 || trimmed.length > 2048) {
    return fail("url", "URL must be 1-2048 characters")
  }
  if (!/^https?:\/\//.test(trimmed)) {
    return fail("url", "URL must be an absolute http(s) URL")
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.username !== "" || parsed.password !== "") {
      return fail("url", "URL must not contain credentials")
    }
    return Effect.succeed(trimmed)
  } catch {
    return fail("url", "URL must be an absolute http(s) URL")
  }
}

export const makeMonitor = Effect.fn("Monitor.makeMonitor")(function*(
  input: MakeMonitorInput,
) {
  const name = input.name.trim()
  if (name.length === 0 || name.length > 80) {
    return yield* fail("name", "Monitor name must be 1-80 characters")
  }
  if (!VALID_INTERVALS.includes(input.intervalMinutes)) {
    return yield* new ValidationError({
      field: "intervalMinutes",
      message: "intervalMinutes must be one of 1, 5, 15, 30, 60",
    })
  }
  if (!Number.isInteger(input.timeoutMs) || input.timeoutMs < 3000 || input.timeoutMs > 30000) {
    return yield* fail("timeoutMs", "timeoutMs must be an integer between 3000 and 30000")
  }
  const url = yield* validateUrl(input.url)
  const headers = input.headers !== undefined ? yield* validateHeaders(input.headers) : undefined

  const base = input.lastCheckAt ?? input.createdAt
  const nextCheckAt = computeNextCheckAt(base, input.intervalMinutes)

  return new Monitor({
    id: input.id,
    teamId: input.teamId,
    createdByUserId: input.createdByUserId,
    name,
    url,
    intervalMinutes: input.intervalMinutes as IntervalMinutes,
    timeoutMs: input.timeoutMs,
    ...(input.expectedStatus !== undefined ? { expectedStatus: input.expectedStatus } : {}),
    ...(headers !== undefined ? { headers } : {}),
    paused: input.paused,
    ...(input.lastCheckAt !== undefined ? { lastCheckAt: input.lastCheckAt } : {}),
    ...(input.lastStatus !== undefined ? { lastStatus: input.lastStatus } : {}),
    nextCheckAt,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  })
})
