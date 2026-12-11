export interface HttpError {
  readonly status: number
  readonly body: Record<string, unknown>
}

const isTagged = (error: unknown): error is { _tag: string } & Record<string, unknown> =>
  typeof error === "object" && error !== null && "_tag" in error &&
  typeof (error as { _tag: unknown })._tag === "string"

/** Maps typed domain/application errors to HTTP status + sanitized JSON. Never leaks causes. */
export const toHttpError = (error: unknown): HttpError => {
  if (!isTagged(error)) {
    return { status: 500, body: { tag: "InternalError", message: "Internal error" } }
  }
  switch (error._tag) {
    case "ValidationError":
      return {
        status: 400,
        body: {
          tag: error._tag,
          ...(typeof error["field"] === "string" ? { field: error["field"] } : {}),
          message: typeof error["message"] === "string" ? error["message"] : "Invalid input",
          // Script problems carry every line-numbered issue, for the editor.
          ...(Array.isArray(error["issues"]) ? { issues: error["issues"] } : {}),
        },
      }
    case "NotAuthenticated":
      return { status: 401, body: { tag: error._tag, message: "Not authenticated" } }
    case "NotAuthorized":
      return { status: 403, body: { tag: error._tag, message: "Not authorized" } }
    case "NotFound":
      return { status: 404, body: { tag: error._tag, message: "Not found" } }
    case "Conflict":
      return {
        status: 409,
        body: {
          tag: error._tag,
          message: typeof error["message"] === "string" ? error["message"] : "Conflict",
        },
      }
    case "QuotaExceeded":
      return { status: 429, body: { tag: error._tag, message: "Quota exceeded" } }
    case "GuestRunNotClaimable": {
      const reason = typeof error["reason"] === "string" ? error["reason"] : "claimed"
      return {
        status: reason === "visitor" ? 403 : 410,
        body: {
          tag: error._tag,
          reason,
          message: typeof error["message"] === "string" ? error["message"] : "This run can't be claimed.",
        },
      }
    }
    case "DemoBusy":
      return {
        status: 503,
        body: { tag: error._tag, message: typeof error["message"] === "string" ? error["message"] : "The demo is busy. Try again in a minute." },
      }
    case "DemoRateLimited":
      return {
        status: 429,
        body: {
          tag: error._tag,
          message: typeof error["message"] === "string" ? error["message"] : "Too many demo runs. Try again later.",
          ...(typeof error["retryAfterSeconds"] === "number" ? { retryAfterSeconds: error["retryAfterSeconds"] } : {}),
        },
      }
    case "RunnerError":
      // Ferrit's own runner failed (not the monitored site); the message is ours, not a cause.
      return {
        status: 503,
        body: { tag: error._tag, message: typeof error["message"] === "string" ? error["message"] : "The test runner is unavailable" },
      }
    case "AiNotConfigured":
      return { status: 409, body: { tag: error._tag, message: typeof error["message"] === "string" ? error["message"] : "Connect an AI provider in Settings → AI first." } }
    case "ModelError":
      // The team's AI provider failed; the message is ours (written by the adapter), never the provider's raw error or the key.
      return {
        status: error["kind"] === "RateLimited" ? 429 : 502,
        body: {
          tag: error._tag,
          kind: typeof error["kind"] === "string" ? error["kind"] : "Unavailable",
          message: typeof error["message"] === "string" ? error["message"] : "The AI provider failed.",
          retryable: error["retryable"] === true,
        },
      }
    case "RepositoryError":
      return { status: 500, body: { tag: "InternalError", message: "Internal error" } }
    default:
      return { status: 500, body: { tag: "InternalError", message: "Internal error" } }
  }
}
