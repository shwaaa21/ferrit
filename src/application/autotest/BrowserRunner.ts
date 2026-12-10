import { Context, type Effect, type Redacted } from "effect"
import type { AutoTestResult } from "../../domain/autotest/AutoTestResult.ts"
import type { AutoTestScript } from "../../domain/autotest/AutoTestScript.ts"
import type { RunnerError } from "../../domain/errors.ts"
import { BROWSERS, DEVICES, type BrowserName, type Device } from "../../domain/autotest/AutoTestSettings.ts"

// The port for running an auto test in a real browser (docs/auto-tests.md §4, §5).
// The Playwright adapter lives in adapters/browser/. An auto test that fails is a
// successful run with a failed AutoTestResult; RunnerError is only for the
// runner itself breaking.

export { BROWSERS, DEVICES }
export type { BrowserName, Device }

export const BROWSER_LABELS: Record<BrowserName, string> = { chromium: "Chromium", firefox: "Firefox", webkit: "WebKit (Safari)" }

export interface RunOptions {
  /** Default chromium. Must be one the runner offers (`BrowserRunner.browsers`). */
  readonly browser?: BrowserName
  readonly device?: Device
  /** Per action. Default 15s, at most 30s. */
  readonly actionTimeoutMs?: number
  /** Per page load. Default 30s, at most 60s. */
  readonly navigationTimeoutMs?: number
  /** Whole run. Default 2 minutes, at most 5. */
  readonly runTimeoutMs?: number
  /** Values for {{secret.NAME}}, keyed by NAME. */
  readonly secrets?: ReadonlyMap<string, Redacted.Redacted<string>>
  /** Sent with every request the page makes. */
  readonly extraHeaders?: Readonly<Record<string, string>>
  /** Requests whose URL contains any of these are blocked (analytics, ads). */
  readonly blockRequests?: ReadonlyArray<string>
  /**
   * Block requests to private, loopback and metadata addresses (the page's own
   * and any it makes), so an auto test can't reach the server's network. Default
   * true; turned off only for local development and tests.
   */
  readonly blockPrivateNetwork?: boolean
}

export interface ResolvedRunOptions {
  readonly browser: BrowserName
  readonly device: Device
  readonly actionTimeoutMs: number
  readonly navigationTimeoutMs: number
  readonly runTimeoutMs: number
  readonly secrets: ReadonlyMap<string, Redacted.Redacted<string>>
  readonly extraHeaders: Readonly<Record<string, string>>
  readonly blockRequests: ReadonlyArray<string>
  readonly blockPrivateNetwork: boolean
}

export const DEFAULT_ACTION_TIMEOUT_MS = 15_000
export const DEFAULT_NAVIGATION_TIMEOUT_MS = 30_000
export const DEFAULT_RUN_TIMEOUT_MS = 120_000

const clamp = (value: number | undefined, fallback: number, max: number): number =>
  value === undefined || !Number.isFinite(value) || value <= 0 ? fallback : Math.min(value, max)

/** Fills in defaults and keeps every limit within its maximum. */
export const resolveRunOptions = (options: RunOptions = {}): ResolvedRunOptions => ({
  browser: options.browser ?? "chromium",
  device: options.device ?? "desktop",
  actionTimeoutMs: clamp(options.actionTimeoutMs, DEFAULT_ACTION_TIMEOUT_MS, 30_000),
  navigationTimeoutMs: clamp(options.navigationTimeoutMs, DEFAULT_NAVIGATION_TIMEOUT_MS, 60_000),
  runTimeoutMs: clamp(options.runTimeoutMs, DEFAULT_RUN_TIMEOUT_MS, 300_000),
  secrets: options.secrets ?? new Map(),
  extraHeaders: options.extraHeaders ?? {},
  blockRequests: (options.blockRequests ?? []).filter((pattern) => pattern.trim() !== ""),
  blockPrivateNetwork: options.blockPrivateNetwork ?? true,
})

export class BrowserRunner extends Context.Service<BrowserRunner, {
  /** Engines this runner can use; the auto test settings page offers these. */
  readonly browsers: ReadonlyArray<BrowserName>
  /** Runs at once on this runner; further runs wait their turn. */
  readonly maxConcurrentRuns: number
  /** Runs an auto test. Waits for a free slot when `maxConcurrentRuns` are already running. */
  readonly run: (script: AutoTestScript, options?: RunOptions) => Effect.Effect<AutoTestResult, RunnerError>
}>()("ferrit/BrowserRunner") {}
