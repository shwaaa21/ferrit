import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"
import {
  ApiError,
  fetchChecks,
  fetchMonitors,
  fetchTeams,
  mergeCheckSamples,
  type DashboardCheckSample,
  type DashboardMonitorView,
} from "./client.ts"
import type { TeamOption } from "../lib/teams.ts"
import { authClient } from "./auth-client.ts"
import { TeamOptionSchema } from "../lib/teams.ts"

const STALE_TIME = "30 seconds"

// --- Schemas ---------------------------------------------------------------



export const MonitorStatusSchema = Schema.Literals(["up", "down", "paused", "pending"])

export const MonitorKindSchema = Schema.Literals(["http", "auto_test"])

export const DashboardMonitorSchema = Schema.Struct({
  id: Schema.String,
  teamId: Schema.String,
  kind: MonitorKindSchema,
  name: Schema.String,
  url: Schema.String,
  status: MonitorStatusSchema,
})

export const DashboardCheckSampleSchema = Schema.Struct({
  success: Schema.Boolean,
  latencyMs: Schema.Number,
  checkedAt: Schema.String,
})

/** Authenticated user info surfaced from better-auth. */
export const SessionSchema = Schema.NullOr(
  Schema.Struct({
    userName: Schema.optionalKey(Schema.String),
    userEmail: Schema.optionalKey(Schema.String),
  }),
)

export type SessionInfo = typeof SessionSchema.Type

// --- Queries ---------------------------------------------------------------

/** Cookie-session teams loader (replaces TanStack `useTeams`, ADR-005). */
export class Teams extends Query.Service<Teams>()("Teams", {
  success: Schema.Array(TeamOptionSchema),
  error: ApiError,
  staleTime: STALE_TIME,
}) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: () => fetchTeams(),
      catch: (cause) => toApiError(cause, "Failed to load teams"),
    })
  )
}

/** Team monitors loader. Re-fetches when teamId changes. */
export class Monitors extends Query.Service<Monitors>()("Monitors", {
  args: { teamId: Schema.String },
  success: Schema.Array(DashboardMonitorSchema),
  error: ApiError,
  staleTime: STALE_TIME,
}) {
  static readonly layer = this.toLayer(({ teamId }) =>
    Effect.tryPromise({
      try: () => fetchMonitors(teamId),
      catch: (cause) => toApiError(cause, "Failed to load monitors"),
    })
  )
}

/** Recent samples across the team's monitors for aggregates/sparklines. */
export class TeamChecks extends Query.Service<TeamChecks>()("TeamChecks", {
  args: { ids: Schema.Array(Schema.String) },
  success: Schema.Array(DashboardCheckSampleSchema),
  error: ApiError,
  staleTime: STALE_TIME,
}) {
  static readonly layer = this.toLayer(({ ids }) =>
    ids.length === 0
      ? Effect.succeed<ReadonlyArray<DashboardCheckSample>>([])
      : Effect.tryPromise({
        try: async () => mergeCheckSamples(await Promise.all(ids.map((id) => fetchChecks(id, 20)))),
        catch: (cause) => toApiError(cause, "Failed to load checks"),
      })
  )
}

/** Authenticated session (better-auth). Null when logged out. */
export class Session extends Query.Service<Session>()("Session", {
  success: SessionSchema,
  staleTime: "0 seconds",
}) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: async () => {
        const res = await authClient.getSession()
        const data = res.data
        if (data === null || data === undefined) {
          return null
        }
        const name = data.user.name
        const email = data.user.email
        return {
          ...(name !== undefined && name !== null ? { userName: name } : {}),
          ...(email !== undefined && email !== null ? { userEmail: email } : {}),
        }
      },
      catch: () => null,
    }).pipe(Effect.orElseSucceed(() => null))
  )
}

export const toApiError = (cause: unknown, fallback: string): ApiError => {
  if (cause instanceof ApiError) {
    return cause
  }
  return new ApiError({ status: 0, message: fallback })
}

// Re-export for callers building ad-hoc queries.
export type { DashboardMonitorView, DashboardCheckSample, TeamOption }
