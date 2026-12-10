import type { Locator, Page } from "playwright"

// `Accept cookies` / `Reject cookies` (docs/auto-tests.md §5.8): a curated list of
// consent managers, matched by their stable button ids/attributes, clicked with
// a real (trusted) click. Then a narrow fallback by exact button wording. The
// runner never answers a banner unless the script says to.

interface ConsentManager {
  readonly name: string
  readonly accept: string
  readonly reject: string
}

export const CONSENT_MANAGERS: ReadonlyArray<ConsentManager> = [
  { name: "OneTrust", accept: "#onetrust-accept-btn-handler", reject: "#onetrust-reject-all-handler" },
  {
    name: "Cookiebot",
    accept: "#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll, #CybotCookiebotDialogBodyButtonAccept",
    reject: "#CybotCookiebotDialogBodyButtonDecline",
  },
  { name: "Didomi", accept: "#didomi-notice-agree-button", reject: "#didomi-notice-disagree-button" },
  { name: "Usercentrics", accept: '[data-testid="uc-accept-all-button"]', reject: '[data-testid="uc-deny-all-button"]' },
  { name: "TrustArc", accept: "#truste-consent-button", reject: "#truste-consent-required" },
  { name: "CookieYes", accept: ".cky-btn-accept", reject: ".cky-btn-reject" },
  { name: "Complianz", accept: ".cmplz-btn.cmplz-accept", reject: ".cmplz-btn.cmplz-deny" },
]

const FALLBACK_WORDING = {
  accept: /^\s*(accept all( cookies)?|accept cookies|allow all( cookies)?|allow cookies|agree( to all)?|i accept)\s*$/i,
  reject: /^\s*(reject all( cookies)?|reject cookies|decline all( cookies)?|decline cookies|deny all|necessary only|only necessary( cookies)?)\s*$/i,
} as const

export type ConsentOutcome =
  | { readonly clicked: true; readonly by: string }
  | { readonly clicked: false }

/**
 * Waits up to `timeoutMs` for a known banner's button (or an exactly-worded
 * one), clicks it, and waits for it to go. A page with no banner is not a
 * failure: banners vary by region and returning visitors.
 */
export const answerCookieBanner = async (page: Page, choice: "accept" | "reject", timeoutMs: number): Promise<ConsentOutcome> => {
  const known = CONSENT_MANAGERS.map((manager) => ({
    by: manager.name,
    locator: page.locator(choice === "accept" ? manager.accept : manager.reject).filter({ visible: true }),
  }))
  const fallback = { by: "its button", locator: page.getByRole("button", { name: FALLBACK_WORDING[choice] }).filter({ visible: true }) }
  const options: ReadonlyArray<{ readonly by: string; readonly locator: Locator }> = [...known, fallback]
  const any = options.slice(1).reduce((all, option) => all.or(option.locator), (options[0] as { locator: Locator }).locator)
  try {
    await any.first().waitFor({ state: "visible", timeout: timeoutMs })
  } catch {
    return { clicked: false }
  }
  for (const option of options) {
    if ((await option.locator.count()) === 0) continue
    const button = option.locator.first()
    await button.click({ timeout: timeoutMs })
    await button.waitFor({ state: "hidden", timeout: timeoutMs }).catch(() => undefined)
    return { clicked: true, by: option.by }
  }
  return { clicked: false }
}
