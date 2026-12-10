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

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

/**
 * Whether a hostname names a private, loopback, link-local or cloud-metadata
 * address, as written (no DNS lookup). Used to stop a server-side browser from
 * being pointed at Ferrit's own network; DNS names that resolve to private
 * addresses need resolver-level blocking as well (hardening, M6).
 */
export const isPrivateHost = (rawHostname: string): boolean => {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "")
  if (host === "localhost" || host.endsWith(".localhost") || host === "metadata.google.internal" || host.endsWith(".internal")) return true
  const v4 = IPV4.exec(host)
  if (v4 !== null) {
    const [a, b] = [Number(v4[1]), Number(v4[2])]
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  }
  if (host.includes(":")) {
    if (host === "::" || host === "::1") return true
    if (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host)) return true
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(host)
    if (mapped !== null) return isPrivateHost(mapped[1] as string)
  }
  return false
}
