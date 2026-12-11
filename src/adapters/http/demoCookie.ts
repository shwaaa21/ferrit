// The `ferrit_demo` visitor cookie: names the browser a guest run (the /demo
// playground) belongs to. The server issues it as a random UUID.

export const DEMO_COOKIE = "ferrit_demo"
const DEMO_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60

/** What the server issues: a UUID. Anything else is ignored and replaced. */
const VISITOR_ID = /^[A-Za-z0-9-]{1,64}$/

/**
 * The visitor id from a Cookie header, or undefined when it's missing, blank
 * or not one the server would have issued — the caller then issues a fresh one.
 */
export const readDemoVisitor = (cookieHeader: string | undefined): string | undefined => {
  if (cookieHeader === undefined || cookieHeader.length === 0) return undefined
  for (const part of cookieHeader.split(";")) {
    const [key, ...rest] = part.trim().split("=")
    if (key !== DEMO_COOKIE) continue
    let value: string
    try {
      value = decodeURIComponent(rest.join("=")).trim()
    } catch {
      return undefined
    }
    return VISITOR_ID.test(value) ? value : undefined
  }
  return undefined
}

/** `secure` when the site is served over HTTPS, so the cookie never travels in the clear. */
export const demoCookieHeader = (visitorId: string, options: { readonly secure?: boolean } = {}): string =>
  `${DEMO_COOKIE}=${encodeURIComponent(visitorId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DEMO_COOKIE_MAX_AGE_SECONDS}${options.secure === true ? "; Secure" : ""}`
