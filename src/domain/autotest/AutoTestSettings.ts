import { Schema } from "effect"

// How an auto test runs (docs/auto-tests.md §3.6), stored with the monitor.

/** Browser engines: Chromium (Chrome, Edge), Firefox, and WebKit (Safari's engine). */
export const BROWSERS = ["chromium", "firefox", "webkit"] as const
export type BrowserName = (typeof BROWSERS)[number]

export const DEVICES = ["desktop", "laptop", "tablet", "mobile"] as const
export type Device = (typeof DEVICES)[number]

export const AutoTestSettings = Schema.Struct({
  browser: Schema.Literals(BROWSERS),
  device: Schema.Literals(DEVICES),
  /** Requests whose URL contains any of these are blocked (analytics, ads). */
  blockRequests: Schema.optional(Schema.Array(Schema.String)),
  /**
   * Apply an AI fix without waiting for approval, when an auto test starts
   * failing and the fix passes two replays (docs/auto-tests.md §6.4a). The
   * team is told, and Undo restores the previous script. Default off.
   */
  autoApplyFixes: Schema.optional(Schema.Boolean),
})
export type AutoTestSettings = typeof AutoTestSettings.Type

export const DEFAULT_AUTO_TEST_SETTINGS: AutoTestSettings = { browser: "chromium", device: "desktop" }

export const MAX_BLOCK_PATTERNS = 20

/** Problems with a settings value, in plain words; empty when valid. */
export const validateAutoTestSettings = (settings: AutoTestSettings): ReadonlyArray<string> => {
  const problems: Array<string> = []
  if (!(BROWSERS as ReadonlyArray<string>).includes(settings.browser)) problems.push(`"${settings.browser}" isn't a browser Ferrit runs.`)
  if (!(DEVICES as ReadonlyArray<string>).includes(settings.device)) problems.push(`"${settings.device}" isn't a device Ferrit emulates.`)
  const patterns = settings.blockRequests ?? []
  if (patterns.length > MAX_BLOCK_PATTERNS) problems.push(`Block at most ${MAX_BLOCK_PATTERNS} request patterns.`)
  if (patterns.some((p) => p.trim() === "" || p.length > 200)) problems.push("Each blocked pattern must be 1-200 characters.")
  return problems
}

/** The secret names a script uses, e.g. {{secret.SHOP_PASSWORD}} → SHOP_PASSWORD. */
export const secretNamesIn = (script: string): ReadonlyArray<string> =>
  [...new Set([...script.matchAll(/\{\{\s*secret\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)].map((m) => m[1] as string))]

export const isBrowserName = (value: string): value is BrowserName => (BROWSERS as ReadonlyArray<string>).includes(value)
export const isDevice = (value: string): value is Device => (DEVICES as ReadonlyArray<string>).includes(value)
