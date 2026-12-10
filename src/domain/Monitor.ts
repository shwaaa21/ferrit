import { DateTime, Effect, Schema } from "effect"
import { ValidationError } from "./errors.ts"
import { AutoTestSettings, DEFAULT_AUTO_TEST_SETTINGS, validateAutoTestSettings } from "./autotest/AutoTestSettings.ts"
import { parseAutoTestScript } from "./autotest/parseAutoTestScript.ts"

/** `http`: a GET with an expected status. `auto_test`: a browser auto test script (docs/auto-tests.md). */
export const MonitorKind = Schema.Literals(["http", "auto_test"])
export type MonitorKind = typeof MonitorKind.Type

/** AutoTests need a real browser per run, so they run at most every 5 minutes. */
export const MIN_AUTO_TEST_INTERVAL_MINUTES = 5
export const MAX_SCRIPT_LENGTH = 20_000

export const IntervalMinutes = Schema.Literals([1, 5, 15, 30, 60])
export type IntervalMinutes = typeof IntervalMinutes.Type

export class Monitor extends Schema.Class<Monitor>("Monitor")({
  id: Schema.String,
  teamId: Schema.String,
  createdByUserId: Schema.String,
  /** Absent on monitors saved before auto tests existed: treat as `http` (use `monitorKind`). */
  kind: Schema.optional(MonitorKind),
  name: Schema.String,
  url: Schema.String,
  intervalMinutes: IntervalMinutes,
  timeoutMs: Schema.Int,
  expectedStatus: Schema.optional(Schema.String),
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  /** Auto tests: the script source, exactly as written. */
  script: Schema.optional(Schema.String),
  /** Auto tests: how the auto test runs. */
  autoTestSettings: Schema.optional(AutoTestSettings),
  paused: Schema.Boolean,
  lastCheckAt: Schema.optional(Schema.DateTimeUtc),
  lastStatus: Schema.optional(Schema.Literals(["up", "down"])),
  nextCheckAt: Schema.DateTimeUtc,
  deletedAt: Schema.optional(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}

export const monitorKind = (monitor: Pick<Monitor, "kind">): MonitorKind => monitor.kind ?? "http"

export interface MakeMonitorInput {
  readonly id: string
  readonly teamId: string
  readonly createdByUserId: string
  readonly kind?: MonitorKind | undefined
  readonly name: string
  /** HTTP monitors: required. Auto tests: ignored; taken from the script's first Go to. */
  readonly url: string
  readonly script?: string | undefined
  readonly autoTestSettings?: AutoTestSettings | undefined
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
  kind: monitorKind(monitor),
  name: monitor.name,
  url: monitor.url,
  intervalMinutes: monitor.intervalMinutes,
  timeoutMs: monitor.timeoutMs,
  ...(monitor.expectedStatus !== undefined ? { expectedStatus: monitor.expectedStatus } : {}),
  ...(monitor.headers !== undefined ? { headers: redactHeaders(monitor.headers) } : {}),
  ...(monitor.script !== undefined ? { script: monitor.script } : {}),
  ...(monitor.autoTestSettings !== undefined ? { autoTestSettings: monitor.autoTestSettings } : {}),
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

/**
 * Checks an auto test's script and settings. Its URL (shown in lists and
 * checked against private addresses) is the script's first Go to.
 */
const validateAutoTest = Effect.fn("Monitor.validateAutoTest")(function*(input: MakeMonitorInput) {
  if (input.intervalMinutes < MIN_AUTO_TEST_INTERVAL_MINUTES) {
    return yield* fail("intervalMinutes", `AutoTests run at most every ${MIN_AUTO_TEST_INTERVAL_MINUTES} minutes`)
  }
  if (input.headers !== undefined || input.expectedStatus !== undefined) {
    return yield* fail("kind", "Headers and an expected status belong to HTTP monitors")
  }
  const script = input.script ?? ""
  if (script.trim() === "") return yield* fail("script", "Write the auto test's script")
  if (script.length > MAX_SCRIPT_LENGTH) return yield* fail("script", `Scripts are limited to ${MAX_SCRIPT_LENGTH} characters`)
  const parsed = parseAutoTestScript(script)
  const errors = parsed.issues.filter((issue) => issue.severity === "error")
  if (errors.length > 0) {
    return yield* new ValidationError({ field: "script", message: (errors[0] as { message: string }).message, issues: errors })
  }
  const first = parsed.script.steps[0]?.actions[0]
  if (first === undefined || first._tag !== "GoTo" || first.url.startsWith("/") || first.url.includes("{{")) {
    return yield* fail("script", "Start the auto test with a Go to line and a full URL, such as Go to https://example.com")
  }
  const settings = input.autoTestSettings ?? DEFAULT_AUTO_TEST_SETTINGS
  const problems = validateAutoTestSettings(settings)
  if (problems.length > 0) return yield* fail("autoTestSettings", problems.join(" "))
  return { url: first.url, script, settings }
})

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
  const kind = input.kind ?? "http"
  const autoTest = kind === "auto_test" ? yield* validateAutoTest(input) : undefined
  if (kind === "http" && (input.script !== undefined || input.autoTestSettings !== undefined)) {
    return yield* fail("kind", "A script and auto test settings belong to auto tests")
  }
  const url = yield* validateUrl(autoTest?.url ?? input.url)
  const headers = input.headers !== undefined ? yield* validateHeaders(input.headers) : undefined

  const base = input.lastCheckAt ?? input.createdAt
  const nextCheckAt = computeNextCheckAt(base, input.intervalMinutes)

  return new Monitor({
    id: input.id,
    teamId: input.teamId,
    createdByUserId: input.createdByUserId,
    kind,
    name,
    url,
    intervalMinutes: input.intervalMinutes as IntervalMinutes,
    timeoutMs: input.timeoutMs,
    ...(input.expectedStatus !== undefined ? { expectedStatus: input.expectedStatus } : {}),
    ...(headers !== undefined ? { headers } : {}),
    ...(autoTest !== undefined ? { script: autoTest.script, autoTestSettings: autoTest.settings } : {}),
    paused: input.paused,
    ...(input.lastCheckAt !== undefined ? { lastCheckAt: input.lastCheckAt } : {}),
    ...(input.lastStatus !== undefined ? { lastStatus: input.lastStatus } : {}),
    nextCheckAt,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  })
})
