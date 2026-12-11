import { Schema } from "effect"

export class ValidationError extends Schema.TaggedError<ValidationError>()("ValidationError", {
  field: Schema.optional(Schema.String),
  message: Schema.String,
  issues: Schema.optional(Schema.Array(Schema.Unknown)),
}) {}

export class Conflict extends Schema.TaggedError<Conflict>()("Conflict", {
  message: Schema.String,
}) {}

export class NotAuthenticated extends Schema.TaggedError<NotAuthenticated>()("NotAuthenticated", {
  message: Schema.String,
}) {}

export class NotAuthorized extends Schema.TaggedError<NotAuthorized>()("NotAuthorized", {
  resource: Schema.String,
  resourceId: Schema.String,
}) {}

export class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  resource: Schema.String,
  id: Schema.String,
}) {}

export class RepositoryError extends Schema.TaggedError<RepositoryError>()("RepositoryError", {
  cause: Schema.Unknown,
  operation: Schema.String,
}) {}

export class QuotaExceeded extends Schema.TaggedError<QuotaExceeded>()("QuotaExceeded", {
  limit: Schema.Int,
  current: Schema.Int,
}) {}

/** A guest run (the /demo playground) can't be claimed: it expired, was already claimed, or belongs to another visitor. */
export class GuestRunNotClaimable extends Schema.TaggedError<GuestRunNotClaimable>()("GuestRunNotClaimable", {
  reason: Schema.Literals(["expired", "claimed", "visitor"]),
  message: Schema.String,
}) {}

/** Every /demo playground slot is running a guest's test; the visitor should try again shortly. */
export class DemoBusy extends Schema.TaggedError<DemoBusy>()("DemoBusy", {
  message: Schema.String,
}) {}

/** One client address has used its /demo runs for now; it may run again after `retryAfterSeconds`. */
export class DemoRateLimited extends Schema.TaggedError<DemoRateLimited>()("DemoRateLimited", {
  message: Schema.String,
  retryAfterSeconds: Schema.Int,
}) {}

export class CheckError extends Schema.TaggedError<CheckError>()("CheckError", {
  kind: Schema.Literals(["Timeout", "DnsError", "NetworkError", "StatusMismatch"]),
  message: Schema.String,
}) {}

export class EmailError extends Schema.TaggedError<EmailError>()("EmailError", {
  kind: Schema.Literals(["ProviderError", "RateLimited"]),
  message: Schema.String,
  retryable: Schema.Boolean,
}) {}

/** An AI feature was used by a team that hasn't connected an AI provider (Settings → AI). */
export class AiNotConfigured extends Schema.TaggedError<AiNotConfigured>()("AiNotConfigured", {
  message: Schema.String,
}) {}

/**
 * A call to a team's AI provider failed. `kind` says what to tell the user:
 * a bad key, the provider's rate limit, the provider being down, a refusal, a
 * request the provider rejected, or a provider Ferrit has no adapter for.
 */
export class ModelError extends Schema.TaggedError<ModelError>()("ModelError", {
  kind: Schema.Literals(["Auth", "RateLimited", "Unavailable", "Refused", "InvalidRequest", "UnsupportedProvider"]),
  provider: Schema.String,
  message: Schema.String,
  retryable: Schema.Boolean,
}) {}

/**
 * The test runner itself failed (the browser wouldn't start, the worker ran
 * out of memory). Failures of the monitored site are not errors: they are a
 * failed AutoTestResult.
 */
export class RunnerError extends Schema.TaggedError<RunnerError>()("RunnerError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown),
}) {}
