import { Schema } from "effect"
import { sendJson } from "./client.ts"

// API client for journey monitors, run results and team secrets (J3 endpoints).
// Schemas double as the Query result types.

const enc = encodeURIComponent

export const BrowserNameSchema = Schema.Literals(["chromium", "firefox", "webkit"])
export const DeviceSchema = Schema.Literals(["desktop", "laptop", "tablet", "mobile"])

export const JourneySettingsSchema = Schema.Struct({
  browser: BrowserNameSchema,
  device: DeviceSchema,
  blockRequests: Schema.optionalKey(Schema.Array(Schema.String)),
})
export type JourneySettingsView = typeof JourneySettingsSchema.Type

export const MonitorDetailSchema = Schema.Struct({
  id: Schema.String,
  teamId: Schema.String,
  kind: Schema.Literals(["http", "journey"]),
  name: Schema.String,
  url: Schema.String,
  intervalMinutes: Schema.Number,
  timeoutMs: Schema.Number,
  paused: Schema.Boolean,
  lastStatus: Schema.optionalKey(Schema.Literals(["up", "down"])),
  lastCheckAt: Schema.optionalKey(Schema.String),
  script: Schema.optionalKey(Schema.String),
  journeySettings: Schema.optionalKey(JourneySettingsSchema),
})
export type MonitorDetail = typeof MonitorDetailSchema.Type

export const CheckRowSchema = Schema.Struct({
  id: Schema.String,
  checkedAt: Schema.String,
  success: Schema.Boolean,
  latencyMs: Schema.Number,
  statusCode: Schema.optionalKey(Schema.Number),
  errorTag: Schema.optionalKey(Schema.String),
  errorMessage: Schema.optionalKey(Schema.String),
})
export type CheckRow = typeof CheckRowSchema.Type

const ActionStatusSchema = Schema.Literals(["passed", "failed", "skipped"])

export const JourneyRunSchema = Schema.Struct({
  checkId: Schema.String,
  monitorId: Schema.String,
  result: Schema.Struct({
    status: Schema.Literals(["passed", "failed"]),
    browser: Schema.optionalKey(Schema.String),
    startedAt: Schema.String,
    durationMs: Schema.Number,
    failedLine: Schema.optionalKey(Schema.Number),
    finalUrl: Schema.optionalKey(Schema.String),
    finalTitle: Schema.optionalKey(Schema.String),
    steps: Schema.Array(Schema.Struct({
      title: Schema.optionalKey(Schema.String),
      line: Schema.Number,
      status: ActionStatusSchema,
      actions: Schema.Array(Schema.Struct({
        line: Schema.Number,
        description: Schema.String,
        status: ActionStatusSchema,
        durationMs: Schema.Number,
        notes: Schema.Array(Schema.String),
        error: Schema.optionalKey(Schema.String),
      })),
    })),
    screenshots: Schema.Array(Schema.Struct({ name: Schema.String, line: Schema.Number, url: Schema.String })),
    consoleErrors: Schema.Array(Schema.String),
    failedRequests: Schema.Array(Schema.Struct({ method: Schema.String, url: Schema.String, outcome: Schema.String })),
  }),
})
export type JourneyRun = typeof JourneyRunSchema.Type

export const JourneyOptionsSchema = Schema.Struct({
  enabled: Schema.Boolean,
  browsers: Schema.Array(BrowserNameSchema),
  devices: Schema.Array(DeviceSchema),
  maxConcurrentRuns: Schema.Number,
  secrets: Schema.Boolean,
})
export type JourneyOptions = typeof JourneyOptionsSchema.Type

export const SecretInfoSchema = Schema.Struct({ name: Schema.String, updatedAt: Schema.String, updatedByUserId: Schema.String })
export type SecretInfoView = typeof SecretInfoSchema.Type

const decode = <S extends Schema.Top>(schema: S) => (value: unknown): S["Type"] => Schema.decodeUnknownSync(schema as never)(value) as S["Type"]

export const fetchMonitor = async (id: string): Promise<MonitorDetail> =>
  decode(MonitorDetailSchema)(await sendJson("GET", `/api/monitors/${enc(id)}`, undefined, "Failed to load the monitor"))

export const fetchCheckHistory = async (monitorId: string, limit = 20): Promise<ReadonlyArray<CheckRow>> =>
  decode(Schema.Array(CheckRowSchema))(await sendJson("GET", `/api/monitors/${enc(monitorId)}/checks?limit=${limit}`, undefined, "Failed to load checks"))

export const fetchJourneyRun = async (checkId: string): Promise<JourneyRun> =>
  decode(JourneyRunSchema)(await sendJson("GET", `/api/checks/${enc(checkId)}/journey`, undefined, "Failed to load the run"))

export const fetchJourneyOptions = async (): Promise<JourneyOptions> =>
  decode(JourneyOptionsSchema)(await sendJson("GET", "/api/journeys/options", undefined, "Failed to load journey options"))

export interface NewJourneyInput {
  readonly name: string
  readonly script: string
  readonly intervalMinutes: number
  readonly journeySettings: JourneySettingsView
}

export const createJourneyMonitor = async (teamId: string, input: NewJourneyInput): Promise<MonitorDetail> =>
  decode(MonitorDetailSchema)(await sendJson("POST", `/api/teams/${enc(teamId)}/monitors`, { kind: "journey", ...input }, "Failed to create the journey"))

export interface MonitorPatch {
  readonly name?: string
  readonly url?: string
  readonly script?: string
  readonly intervalMinutes?: number
  readonly journeySettings?: JourneySettingsView
  readonly paused?: boolean
}

export const updateMonitor = async (id: string, patch: MonitorPatch): Promise<MonitorDetail> =>
  decode(MonitorDetailSchema)(await sendJson("PATCH", `/api/monitors/${enc(id)}`, patch, "Failed to save the monitor"))

export const deleteMonitor = async (id: string): Promise<void> => {
  await sendJson("DELETE", `/api/monitors/${enc(id)}`, undefined, "Failed to delete the monitor")
}

/** Runs a check now and waits for it (a journey can take a while). */
export const runCheckNow = async (id: string): Promise<CheckRow> =>
  decode(CheckRowSchema)(await sendJson("POST", `/api/monitors/${enc(id)}/check`, undefined, "Failed to run the check"))

export const listSecrets = async (teamId: string): Promise<ReadonlyArray<SecretInfoView>> =>
  decode(Schema.Array(SecretInfoSchema))(await sendJson("GET", `/api/teams/${enc(teamId)}/secrets`, undefined, "Failed to load secrets"))

export const putSecret = async (teamId: string, name: string, value: string): Promise<void> => {
  await sendJson("PUT", `/api/teams/${enc(teamId)}/secrets/${enc(name)}`, { value }, "Failed to save the secret")
}

export const removeSecret = async (teamId: string, name: string): Promise<void> => {
  await sendJson("DELETE", `/api/teams/${enc(teamId)}/secrets/${enc(name)}`, undefined, "Failed to delete the secret")
}
