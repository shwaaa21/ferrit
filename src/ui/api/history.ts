import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"
import { ApiError, sendJson } from "./client.ts"
import { toApiError } from "./queries.ts"

// API client for an auto test's AI triage, script versions (Undo) and alert
// recipients (docs/auto-tests.md §6.4a, M4).

const enc = encodeURIComponent

export const TriageViewSchema = Schema.Struct({
  id: Schema.String,
  monitorId: Schema.String,
  checkId: Schema.String,
  createdAt: Schema.String,
  verdict: Schema.Literals(["fix", "site_broken", "unclear"]),
  explanation: Schema.String,
  baseScript: Schema.String,
  proposedScript: Schema.optionalKey(Schema.String),
  applied: Schema.Literals(["no", "auto", "approved"]),
  model: Schema.String,
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
})
export type TriageView = typeof TriageViewSchema.Type

export const ScriptVersionSchema = Schema.Struct({
  version: Schema.Number,
  script: Schema.String,
  createdAt: Schema.String,
  author: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("user"), userId: Schema.String }),
    Schema.Struct({ kind: Schema.Literal("ai"), approvedByUserId: Schema.optionalKey(Schema.String) }),
  ]),
  note: Schema.optionalKey(Schema.String),
})
export type ScriptVersionView = typeof ScriptVersionSchema.Type

export const AlertHistoryItemSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["down", "recovery", "update"]),
  recipient: Schema.String,
  status: Schema.Literals(["sent", "failed", "throttled"]),
  sentAt: Schema.String,
  error: Schema.optionalKey(Schema.String),
})

const decode = <S extends Schema.Top>(schema: S) => (value: unknown): S["Type"] =>
  Schema.decodeUnknownSync(schema as never, { onExcessProperty: "ignore" })(value) as S["Type"]

export const fetchTriage = async (monitorId: string): Promise<TriageView | null> =>
  decode(Schema.NullOr(TriageViewSchema))(await sendJson("GET", `/api/monitors/${enc(monitorId)}/triage`, undefined, "Couldn't load the AI's verdict"))

export const applyTriage = async (monitorId: string, triageId: string): Promise<void> => {
  await sendJson("POST", `/api/monitors/${enc(monitorId)}/triage/${enc(triageId)}/apply`, undefined, "Couldn't apply the fix")
}

export const fetchScriptVersions = async (monitorId: string): Promise<ReadonlyArray<ScriptVersionView>> =>
  decode(Schema.Array(ScriptVersionSchema))(await sendJson("GET", `/api/monitors/${enc(monitorId)}/script-versions`, undefined, "Couldn't load the script's history"))

export const undoScript = async (monitorId: string): Promise<void> => {
  await sendJson("POST", `/api/monitors/${enc(monitorId)}/script-versions/undo`, undefined, "Couldn't undo")
}

export const fetchRecipients = async (monitorId: string): Promise<ReadonlyArray<string>> =>
  decode(Schema.Struct({ emails: Schema.Array(Schema.String) }))(await sendJson("GET", `/api/monitors/${enc(monitorId)}/alerts`, undefined, "Couldn't load alert recipients")).emails

export const saveRecipients = async (monitorId: string, emails: ReadonlyArray<string>): Promise<ReadonlyArray<string>> =>
  decode(Schema.Struct({ emails: Schema.Array(Schema.String) }))(await sendJson("PUT", `/api/monitors/${enc(monitorId)}/alerts`, { emails }, "Couldn't save alert recipients")).emails

export const fetchAlertHistory = async (monitorId: string): Promise<ReadonlyArray<typeof AlertHistoryItemSchema.Type>> =>
  decode(Schema.Array(AlertHistoryItemSchema))(await sendJson("GET", `/api/monitors/${enc(monitorId)}/alerts/history`, undefined, "Couldn't load alert history"))

/** The newest AI triage of an auto test, or null. Refreshes with the page's checks. */
export class TriageQuery extends Query.Service<TriageQuery>()("Triage", {
  args: { monitorId: Schema.String },
  success: Schema.NullOr(TriageViewSchema),
  error: ApiError,
  staleTime: "10 seconds",
  refetchInterval: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ monitorId }) =>
    Effect.tryPromise({ try: () => fetchTriage(monitorId), catch: (cause) => toApiError(cause, "Couldn't load the AI's verdict") })
  )
}

export class ScriptVersionsQuery extends Query.Service<ScriptVersionsQuery>()("ScriptVersions", {
  args: { monitorId: Schema.String },
  success: Schema.Array(ScriptVersionSchema),
  error: ApiError,
  staleTime: "10 seconds",
}) {
  static readonly layer = this.toLayer(({ monitorId }) =>
    Effect.tryPromise({ try: () => fetchScriptVersions(monitorId), catch: (cause) => toApiError(cause, "Couldn't load the script's history") })
  )
}

export class AlertRecipientsQuery extends Query.Service<AlertRecipientsQuery>()("AlertRecipients", {
  args: { monitorId: Schema.String },
  success: Schema.Array(Schema.String),
  error: ApiError,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(({ monitorId }) =>
    Effect.tryPromise({ try: () => fetchRecipients(monitorId), catch: (cause) => toApiError(cause, "Couldn't load alert recipients") })
  )
}
