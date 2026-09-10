import { Effect } from "effect"
import { ValidationError } from "./errors.ts"

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "169.254.169.254",
  "metadata.google.internal",
])

const fail = (message: string): Effect.Effect<never, ValidationError> =>
  Effect.fail(new ValidationError({ field: "url", message }))

/** Rejects urls pointing at loopback, link-local metadata, or non-http(s) targets. */
export const assertSafeUrl = (rawUrl: string): Effect.Effect<string, ValidationError> => {
  const trimmed = rawUrl.trim()
  if (!/^https?:\/\//i.test(trimmed)) {
    return fail("URL must be an absolute http(s) URL")
  }
  let hostname: string
  try {
    hostname = new URL(trimmed).hostname.toLowerCase()
  } catch {
    return fail("URL must be an absolute http(s) URL")
  }
  const normalized = hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname
  if (BLOCKED_HOSTS.has(normalized)) {
    return fail(`URL host is blocked: ${normalized}`)
  }
  return Effect.succeed(trimmed)
}
