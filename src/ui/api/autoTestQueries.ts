import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"
import { ApiError } from "./client.ts"
import { toApiError } from "./queries.ts"
import {
  CheckRowSchema,
  fetchCheckHistory,
  fetchAutoTestOptions,
  fetchAutoTestRun,
  fetchMonitor,
  AutoTestOptionsSchema,
  AutoTestRunSchema,
  listSecrets,
  MonitorDetailSchema,
  SecretInfoSchema,
} from "./autoTests.ts"

/** One monitor, for its page. */
export class MonitorDetailQuery extends Query.Service<MonitorDetailQuery>()("MonitorDetail", {
  args: { id: Schema.String },
  success: MonitorDetailSchema,
  error: ApiError,
  staleTime: "10 seconds",
}) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.tryPromise({ try: () => fetchMonitor(id), catch: (cause) => toApiError(cause, "Failed to load the monitor") })
  )
}

/** A monitor's recent checks, newest first. Refreshes while the page is open, to pick up scheduled runs. */
export class CheckHistory extends Query.Service<CheckHistory>()("CheckHistory", {
  args: { monitorId: Schema.String },
  success: Schema.Array(CheckRowSchema),
  error: ApiError,
  staleTime: "5 seconds",
  refetchInterval: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ monitorId }) =>
    Effect.tryPromise({ try: () => fetchCheckHistory(monitorId, 20), catch: (cause) => toApiError(cause, "Failed to load checks") })
  )
}

/** An auto test check's step-by-step result. Results never change, so they stay fresh. */
export class AutoTestRunQuery extends Query.Service<AutoTestRunQuery>()("AutoTestRun", {
  args: { checkId: Schema.String },
  success: AutoTestRunSchema,
  error: ApiError,
  staleTime: "1 hour",
}) {
  static readonly layer = this.toLayer(({ checkId }) =>
    Effect.tryPromise({ try: () => fetchAutoTestRun(checkId), catch: (cause) => toApiError(cause, "Failed to load the run") })
  )
}

/** Which browsers and devices this server offers, and whether secrets are available. */
export class AutoTestOptionsQuery extends Query.Service<AutoTestOptionsQuery>()("AutoTestOptions", {
  success: AutoTestOptionsSchema,
  error: ApiError,
  staleTime: "10 minutes",
}) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({ try: () => fetchAutoTestOptions(), catch: (cause) => toApiError(cause, "Failed to load auto test options") })
  )
}

/** A team's secret names (never values). */
export class TeamSecretsQuery extends Query.Service<TeamSecretsQuery>()("TeamSecrets", {
  args: { teamId: Schema.String },
  success: Schema.Array(SecretInfoSchema),
  error: ApiError,
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ teamId }) =>
    Effect.tryPromise({ try: () => listSecrets(teamId), catch: (cause) => toApiError(cause, "Failed to load secrets") })
  )
}
