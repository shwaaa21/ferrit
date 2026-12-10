import type { Locator } from "playwright"
import { isTimeout } from "./targets.ts"

// Plain-English reasons for a failed element action (docs/auto-tests.md §5.3):
// check the element on the page and say what is wrong, in this order — hidden,
// disabled, read-only, covered, removed — before falling back to "didn't
// respond in time". Never Playwright's raw "Timeout 15000ms exceeded".

const CONSENT_HINT = /cookie|consent|gdpr|onetrust|cookiebot|didomi|usercentrics|truste|cky-|cmplz|privacy/i

/** The covering element's opening tag from Playwright's call log, e.g. `<div class="promo">`. */
const coveringElement = (message: string): string | undefined => {
  const match = /(<[a-z][^>]{0,160}>)(?:[^\n]{0,120})?\s+(?:from <[^>]+> subtree\s+)?intercepts pointer events/i.exec(message)
  return match?.[1]
}

const safely = async <A>(read: () => Promise<A>, fallback: A): Promise<A> => {
  try {
    return await read()
  } catch {
    return fallback
  }
}

/**
 * Why an action on `locator` failed. `label` is how the script names the
 * target (`"Sign in"`); `typing` adds the read-only check.
 */
export const explainElementFailure = async (
  error: unknown,
  locator: Locator,
  label: string,
  options: { readonly typing?: boolean; readonly timeoutMs: number },
): Promise<string> => {
  const message = error instanceof Error ? error.message : String(error)
  const quick = { timeout: 1_000 }

  if (/not attached to the DOM|element was detached|Element is not attached/i.test(message)) {
    return `${label} was removed from the page before it could be used.`
  }
  const covering = coveringElement(message)
  if (covering !== undefined || /intercepts pointer events/i.test(message)) {
    if (covering !== undefined && CONSENT_HINT.test(covering)) {
      return `${label} is covered by a cookie banner. Add "Accept cookies" (or "Reject cookies") before this line.`
    }
    return `${label} is covered by another element${covering === undefined ? "" : ` (${covering})`}, so it can't be clicked.`
  }
  if (!(await safely(() => locator.isVisible(), true))) return `${label} is on the page but hidden.`
  if (!(await safely(() => locator.isEnabled(quick), true))) return `${label} is disabled.`
  if (options.typing === true && !(await safely(() => locator.isEditable(quick), true))) return `${label} is read-only.`
  if (/not a <select> element|Element is not a <select>/i.test(message)) return `${label} isn't a dropdown list.`
  if (/Not a checkbox or radio button/i.test(message)) return `${label} isn't a checkbox or radio button.`
  if (isTimeout(error)) return `${label} didn't respond within ${Math.round(options.timeoutMs / 1000)}s.`
  return `${label}: ${firstLine(message)}`
}

/** Why a page load failed: unreachable host, refused connection, timeout, bad certificate. */
export const explainNavigationFailure = (error: unknown, url: string, timeoutMs: number): string => {
  const message = error instanceof Error ? error.message : String(error)
  const host = (() => {
    try {
      return new URL(url).host
    } catch {
      return url
    }
  })()
  if (isTimeout(error)) return `${url} didn't load within ${Math.round(timeoutMs / 1000)}s.`
  if (/ERR_NAME_NOT_RESOLVED/.test(message)) return `couldn't reach ${host}: the address doesn't exist (DNS lookup failed).`
  if (/ERR_CONNECTION_REFUSED/.test(message)) return `couldn't reach ${host}: the connection was refused.`
  if (/ERR_CONNECTION_(RESET|CLOSED)|ERR_EMPTY_RESPONSE/.test(message)) return `${host} closed the connection without answering.`
  if (/ERR_CERT|SSL|certificate/i.test(message)) return `${host} has a certificate problem, so the browser won't trust it.`
  if (/ERR_TOO_MANY_REDIRECTS/.test(message)) return `${url} redirects in a loop.`
  if (/ERR_BLOCKED_BY_CLIENT|ERR_FAILED/.test(message)) return `the browser couldn't load ${url}.`
  return `couldn't load ${url}: ${firstLine(message)}`
}

export const firstLine = (message: string): string =>
  (message.split("\n").find((line) => line.trim() !== "") ?? message).replace(/^[\w.]+:\s*/, "").trim()
