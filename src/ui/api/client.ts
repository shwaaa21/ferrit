import { Predicate, Schema } from "effect"
import { GuestRunResult } from "../../domain/demo/GuestRun.ts"
import type { MonitorStatus } from "../lib/monitorsView.ts"
import type { TeamOption } from "../lib/teams.ts"

export interface ApiMonitor {
  readonly id: string
  readonly teamId: string
  readonly kind?: "http" | "auto_test" | undefined
  readonly name: string
  readonly url: string
  readonly paused: boolean
  readonly lastStatus?: string | undefined
}

/** Whether a reply has the fields a monitor view needs. */
const isApiMonitor = (body: unknown): body is ApiMonitor =>
  Predicate.isObject(body) &&
  Predicate.isString(body["id"]) && Predicate.isString(body["teamId"]) && Predicate.isString(body["name"]) &&
  Predicate.isString(body["url"]) && Predicate.isBoolean(body["paused"])

export interface DashboardMonitorView {
  readonly id: string
  readonly teamId: string
  readonly kind: "http" | "auto_test"
  readonly name: string
  readonly url: string
  readonly status: MonitorStatus
}

export interface CreateMonitorInput {
  readonly name: string
  readonly url: string
  readonly intervalMinutes: number
}

export interface ApiCheck {
  readonly id: string
  readonly monitorId: string
  readonly checkedAt: string
  readonly success: boolean
  readonly latencyMs: number
}

export interface DashboardCheckSample {
  readonly success: boolean
  readonly latencyMs: number
  readonly checkedAt: string
}

const MAX_DASHBOARD_SAMPLES = 50

/** Typed API failure (Schema-backed so it can cross the Effect boundary). */
export const ApiIssue = Schema.Struct({ line: Schema.Number, severity: Schema.String, message: Schema.String })
export type ApiIssue = typeof ApiIssue.Type

export class ApiError extends Schema.TaggedError<ApiError>()("ApiError", {
  status: Schema.Number,
  message: Schema.String,
  tag: Schema.optionalKey(Schema.String),
  field: Schema.optionalKey(Schema.String),
  /** Line-numbered script problems, when the server rejected an auto test script. */
  issues: Schema.optionalKey(Schema.Array(ApiIssue)),
  /** Why a playground run couldn't be kept (`expired`, `claimed` or `visitor`), when the server said. */
  reason: Schema.optionalKey(Schema.String),
}) {}

export const toMonitorViewItem = (api: ApiMonitor): DashboardMonitorView => {
  const status: MonitorStatus = api.paused
    ? "paused"
    : api.lastStatus === "up" || api.lastStatus === "down"
      ? api.lastStatus
      : "pending"
  return { id: api.id, teamId: api.teamId, kind: api.kind === "auto_test" ? "auto_test" : "http", name: api.name, url: api.url, status }
}

type Fetcher = typeof fetch

const readError = async (res: Response, fallback: string): Promise<ApiError> => {
  let tag: string | undefined
  let field: string | undefined
  let issues: Array<ApiIssue> | undefined
  let reason: string | undefined
  let message = fallback
  try {
    const body = (await res.json()) as { tag?: unknown; field?: unknown; message?: unknown; issues?: unknown; reason?: unknown }
    if (Array.isArray(body.issues)) {
      issues = body.issues.filter((i): i is ApiIssue =>
        typeof i === "object" && i !== null && typeof (i as ApiIssue).line === "number" && typeof (i as ApiIssue).message === "string"
      ).map((i) => ({ line: i.line, severity: String(i.severity), message: i.message }))
    }
    if (typeof body.tag === "string") {
      tag = body.tag
    }
    if (typeof body.field === "string") {
      field = body.field
    }
    if (typeof body.reason === "string") {
      reason = body.reason
    }
    if (typeof body.message === "string" && body.message.length > 0) {
      message = body.message
    }
  } catch {
    // Keep fallback message when body is not JSON.
  }
  return new ApiError({
    status: res.status,
    message,
    ...(tag !== undefined ? { tag } : {}),
    ...(field !== undefined ? { field } : {}),
    ...(issues !== undefined ? { issues } : {}),
    ...(reason !== undefined ? { reason } : {}),
  })
}

const fetchGuarded = async (url: string, init: RequestInit, fetcher: Fetcher): Promise<Response> => {
  try {
    return await fetcher(url, init)
  } catch {
    throw new ApiError({ status: 0, message: "Network error: could not reach the server" })
  }
}

const readJson = async (res: Response, url: string): Promise<unknown> => {
  const contentType = res.headers.get("content-type") ?? ""
  if (!contentType.includes("application/json") && !contentType.includes("+json")) {
    throw new ApiError({
      status: res.status,
      message:
        `Unexpected response from ${url} (status ${res.status}): expected JSON but got ${contentType || "no content-type"}. Is the API server running?`,
    })
  }
  try {
    return (await res.json()) as unknown
  } catch {
    throw new ApiError({
      status: res.status,
      message: `Unexpected response from ${url} (status ${res.status}): body was not valid JSON. Is the API server running?`,
    })
  }
}

/** Sends a JSON request (or none) and returns the JSON reply, or undefined for an empty one. Throws ApiError. */
export const sendJson = async (
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  url: string,
  body: unknown,
  fallback: string,
  fetcher: Fetcher = fetch,
): Promise<unknown> => {
  const res = await fetchGuarded(
    url,
    {
      method,
      credentials: "include",
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    },
    fetcher,
  )
  if (!res.ok) throw await readError(res, fallback)
  if (res.status === 204) return undefined
  return readJson(res, url)
}

const getJson = async (url: string, fetcher: Fetcher, fallback: string): Promise<unknown> => {
  const res = await fetchGuarded(url, { credentials: "include" }, fetcher)
  if (!res.ok) {
    throw await readError(res, fallback)
  }
  return readJson(res, url)
}

export const fetchTeams = async (fetcher: Fetcher = fetch): Promise<ReadonlyArray<TeamOption>> => {
  const body = (await getJson("/api/teams", fetcher, "Failed to load teams")) as Array<{
    id: string
    name: string
  }>
  return body.map((t) => ({ id: t.id, name: t.name }))
}

export const fetchMonitors = async (
  teamId: string,
  fetcher: Fetcher = fetch,
): Promise<ReadonlyArray<DashboardMonitorView>> => {
  const body = (await getJson(
    `/api/teams/${encodeURIComponent(teamId)}/monitors`,
    fetcher,
    "Failed to load monitors",
  )) as Array<ApiMonitor>
  return body.map(toMonitorViewItem)
}

export const fetchChecks = async (
  monitorId: string,
  limit: number,
  fetcher: Fetcher = fetch,
): Promise<ReadonlyArray<DashboardCheckSample>> => {
  const url = `/api/monitors/${encodeURIComponent(monitorId)}/checks?limit=${encodeURIComponent(String(limit))}`
  const body = (await getJson(url, fetcher, "Failed to load checks")) as Array<ApiCheck>
  return body.map((check) => ({ success: check.success, latencyMs: check.latencyMs, checkedAt: check.checkedAt }))
}

/** Merges per-monitor samples newest-first for team aggregates. Caps at 50. */
export const mergeCheckSamples = (
  lists: ReadonlyArray<ReadonlyArray<DashboardCheckSample>>,
): ReadonlyArray<DashboardCheckSample> => {
  const all = lists.flat()
  all.sort((a, b) => new Date(b.checkedAt).getTime() - new Date(a.checkedAt).getTime())
  return all.slice(0, MAX_DASHBOARD_SAMPLES)
}

/** What the demo playground gets back after a real run: the verdict and a claim token. */
export interface DemoRunReply {
  readonly token: string
  readonly name: string
  readonly expiresAt: string
  readonly result: GuestRunResult
}

/** Runs the playground script once on the server, in a real browser. */
export const runDemoTest = async (script: string, fetcher: Fetcher = fetch): Promise<DemoRunReply> => {
  const body = (await sendJson("POST", "/api/demo/runs", { script }, "Could not run the test", fetcher)) as {
    token?: unknown
    name?: unknown
    expiresAt?: unknown
    result?: unknown
  }
  if (typeof body.token !== "string" || typeof body.name !== "string" || typeof body.expiresAt !== "string") {
    throw new ApiError({ status: 0, message: "The server sent an unexpected demo reply." })
  }
  try {
    return {
      token: body.token,
      name: body.name,
      expiresAt: body.expiresAt,
      result: Schema.decodeUnknownSync(GuestRunResult)(body.result),
    }
  } catch {
    throw new ApiError({ status: 0, message: "The server sent an unexpected demo result." })
  }
}

/** Keeps a guest run after signing up, turning it into an auto test monitor. */
export const claimDemoRun = async (token: string, fetcher: Fetcher = fetch): Promise<DashboardMonitorView> => {
  const body: unknown = await sendJson("POST", "/api/demo/claim", { token }, "Could not keep the test", fetcher)
  if (!isApiMonitor(body)) {
    throw new ApiError({ status: 0, message: "The server sent an unexpected reply." })
  }
  return toMonitorViewItem(body)
}

export const createMonitor = async (
  teamId: string,
  input: CreateMonitorInput,
  fetcher: Fetcher = fetch,
): Promise<DashboardMonitorView> => {
  const url = `/api/teams/${encodeURIComponent(teamId)}/monitors`
  const res = await fetchGuarded(
    url,
    {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
    fetcher,
  )
  if (!res.ok) {
    throw await readError(res, "Failed to create monitor")
  }
  const body = (await readJson(res, url)) as ApiMonitor
  return toMonitorViewItem(body)
}
