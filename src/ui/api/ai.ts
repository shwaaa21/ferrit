import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"
import { ApiError, sendJson } from "./client.ts"
import { toApiError } from "./queries.ts"

// API client for Settings → AI and AI jobs (docs/auto-tests.md §6). The API key
// is sent once, on save, and never comes back: only its last four characters.

const enc = encodeURIComponent

export const ProviderIdSchema = Schema.Literals(["anthropic", "openai", "google", "openai-compatible"])
export const ModelRatingSchema = Schema.Literals(["recommended", "works", "untested"])

export const TeamAiViewSchema = Schema.Struct({
  providers: Schema.Array(Schema.Struct({ id: ProviderIdSchema, label: Schema.String, suggestedModel: Schema.optionalKey(Schema.String) })),
  settings: Schema.optionalKey(Schema.Struct({
    provider: ProviderIdSchema,
    model: Schema.String,
    baseUrl: Schema.optionalKey(Schema.String),
    keyHint: Schema.String,
    rating: ModelRatingSchema,
    updatedAt: Schema.String,
  })),
})
export type TeamAiView = typeof TeamAiViewSchema.Type

const Usage = Schema.Struct({ turns: Schema.Number, inputTokens: Schema.Number, outputTokens: Schema.Number, cachedInputTokens: Schema.Number })

export const AuthoringEventSchema = Schema.Union([
  Schema.TaggedStruct("Note", { text: Schema.String }),
  Schema.TaggedStruct("LinePassed", { line: Schema.String, notes: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("LineFailed", { line: Schema.String, error: Schema.String }),
  Schema.TaggedStruct("Looked", { url: Schema.String, title: Schema.String }),
  Schema.TaggedStruct("Checking", { attempt: Schema.Number }),
  Schema.TaggedStruct("CheckFailed", { message: Schema.String }),
  Schema.TaggedStruct("Usage", { usage: Usage }),
])
export type AuthoringEventView = typeof AuthoringEventSchema.Type

export const AuthoringResultSchema = Schema.Struct({
  outcome: Schema.Literals(["ready", "gave_up", "limit"]),
  script: Schema.String,
  summary: Schema.optionalKey(Schema.String),
  assumptions: Schema.Array(Schema.String),
  message: Schema.optionalKey(Schema.String),
  replay: Schema.optionalKey(Schema.Struct({ status: Schema.Literals(["passed", "failed"]), durationMs: Schema.Number })),
  model: Schema.String,
  usage: Usage,
})
export type AuthoringResultView = typeof AuthoringResultSchema.Type

export const RepairResultSchema = Schema.Struct({
  verdict: Schema.Literals(["fix", "site_broken", "unclear"]),
  script: Schema.optionalKey(Schema.String),
  explanation: Schema.String,
  replay: Schema.optionalKey(Schema.Struct({ status: Schema.Literals(["passed", "failed"]), durationMs: Schema.Number })),
  model: Schema.String,
  usage: Usage,
})
export type RepairResultView = typeof RepairResultSchema.Type

export const AiJobViewSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  status: Schema.Literals(["running", "finished", "failed", "stopped"]),
  startedAt: Schema.String,
  finishedAt: Schema.optionalKey(Schema.String),
  events: Schema.Array(Schema.Struct({ seq: Schema.Number, at: Schema.String, event: AuthoringEventSchema })),
  result: Schema.optionalKey(AuthoringResultSchema),
  monitorId: Schema.optionalKey(Schema.String),
  baseScript: Schema.optionalKey(Schema.String),
  repair: Schema.optionalKey(RepairResultSchema),
  error: Schema.optionalKey(Schema.Struct({ tag: Schema.String, message: Schema.String })),
  draft: Schema.String,
})
export type AiJobView = typeof AiJobViewSchema.Type

const decode = <S extends Schema.Top>(schema: S) => (value: unknown): S["Type"] =>
  Schema.decodeUnknownSync(schema as never, { onExcessProperty: "ignore" })(value) as S["Type"]

export const fetchTeamAi = async (teamId: string): Promise<TeamAiView> =>
  decode(TeamAiViewSchema)(await sendJson("GET", `/api/teams/${enc(teamId)}/ai`, undefined, "Failed to load AI settings"))

export interface SaveTeamAiInput {
  readonly provider: string
  readonly model: string
  readonly baseUrl?: string
  /** Leave out to keep the saved key. */
  readonly apiKey?: string
}

export const saveTeamAi = async (teamId: string, input: SaveTeamAiInput): Promise<TeamAiView> =>
  decode(TeamAiViewSchema)(await sendJson("PUT", `/api/teams/${enc(teamId)}/ai`, input, "Failed to save AI settings"))

export const removeTeamAi = async (teamId: string): Promise<void> => {
  await sendJson("DELETE", `/api/teams/${enc(teamId)}/ai`, undefined, "Failed to remove the AI key")
}

export interface StartAuthoringInput {
  readonly startUrl: string
  readonly goal: string
  readonly hints?: string
  readonly browser?: string
  readonly device?: string
}

export const startAuthoring = async (teamId: string, input: StartAuthoringInput): Promise<AiJobView> =>
  decode(AiJobViewSchema)(await sendJson("POST", `/api/teams/${enc(teamId)}/auto-tests/author`, input, "Couldn't start writing the auto test"))

export const startRepair = async (monitorId: string, checkId?: string): Promise<AiJobView> =>
  decode(AiJobViewSchema)(await sendJson("POST", `/api/monitors/${enc(monitorId)}/fix`, checkId === undefined ? {} : { checkId }, "Couldn't start looking for a fix"))

export const fetchAiJob = async (jobId: string, after: number): Promise<AiJobView> =>
  decode(AiJobViewSchema)(await sendJson("GET", `/api/ai-jobs/${enc(jobId)}?after=${after}`, undefined, "Couldn't load progress"))

export const stopAiJob = async (jobId: string): Promise<AiJobView> =>
  decode(AiJobViewSchema)(await sendJson("POST", `/api/ai-jobs/${enc(jobId)}/stop`, undefined, "Couldn't stop it"))

/** A team's AI provider settings. Unavailable (503) when the server has no encryption key. */
export class TeamAiQuery extends Query.Service<TeamAiQuery>()("TeamAi", {
  args: { teamId: Schema.String },
  success: TeamAiViewSchema,
  error: ApiError,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(({ teamId }) =>
    Effect.tryPromise({ try: () => fetchTeamAi(teamId), catch: (cause) => toApiError(cause, "Failed to load AI settings") })
  )
}

// --- recorder (docs/auto-tests.md §6.3) ---------------------------------------------

export const RecordingViewSchema = Schema.Struct({
  id: Schema.String,
  viewport: Schema.Struct({ width: Schema.Number, height: Schema.Number }),
  step: Schema.Struct({
    status: Schema.Literals(["passed", "failed", "ignored"]),
    line: Schema.optionalKey(Schema.String),
    notes: Schema.Array(Schema.String),
    error: Schema.optionalKey(Schema.String),
    secret: Schema.optionalKey(Schema.Struct({ name: Schema.String })),
    selectOptions: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  lines: Schema.Array(Schema.String),
})
export type RecordingView = typeof RecordingViewSchema.Type

export type RecorderInputBody =
  | { readonly type: "click"; readonly x: number; readonly y: number }
  | { readonly type: "type"; readonly text: string }
  | { readonly type: "press"; readonly key: string }
  | { readonly type: "select"; readonly option: string }

export const startRecording = async (teamId: string, input: { readonly startUrl: string; readonly browser: string; readonly device: string }): Promise<RecordingView> =>
  decode(RecordingViewSchema)(await sendJson("POST", `/api/teams/${enc(teamId)}/recordings`, input, "Couldn't start recording"))

export const sendRecorderInput = async (recordingId: string, input: RecorderInputBody): Promise<RecordingView> =>
  decode(RecordingViewSchema)(await sendJson("POST", `/api/recordings/${enc(recordingId)}/input`, input, "That didn't record"))

export const finishRecording = async (recordingId: string): Promise<string> =>
  decode(Schema.Struct({ script: Schema.String }))(await sendJson("POST", `/api/recordings/${enc(recordingId)}/finish`, undefined, "Couldn't finish recording")).script

export const startTidy = async (teamId: string, draft: string, settings: { readonly browser: string; readonly device: string }): Promise<AiJobView> =>
  decode(AiJobViewSchema)(await sendJson("POST", `/api/teams/${enc(teamId)}/auto-tests/tidy`, { draft, ...settings }, "Couldn't start the tidy-up"))

export const recordingFrameUrl = (recordingId: string, n: number): string => `/api/recordings/${enc(recordingId)}/frame?n=${n}`
