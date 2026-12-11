import { Context, type Effect, type Option, type Redacted, type Scope } from "effect"
import type { ActionResult, AutoTestResult } from "../../domain/autotest/AutoTestResult.ts"
import type { Action, AutoTestScript } from "../../domain/autotest/AutoTestScript.ts"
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
  /** Record a video of the run, kept in the result only if the run fails. Default false. */
  readonly recordVideo?: boolean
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
  readonly recordVideo: boolean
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
  recordVideo: options.recordVideo ?? false,
})

/** What the page looks like now (docs/auto-tests.md §6.2 `look`). Secrets are masked. */
export interface PageLook {
  readonly url: string
  readonly title: string
  /** The page's accessibility tree as compact YAML (roles, names, states), clipped for size. */
  readonly snapshot: string
}

export interface SessionOptions extends RunOptions {
  /** `Go to` may only visit these hosts and their subdomains: the auto test's own site. */
  readonly allowedHosts: ReadonlyArray<string>
  /** Whole session. Default 10 minutes, at most 15. */
  readonly sessionTimeoutMs?: number
}

export const DEFAULT_SESSION_TIMEOUT_MS = 600_000

/**
 * A live browser driven one action at a time: how the authoring agent works
 * through a site (docs/auto-tests.md §6.2). Closed when its scope closes.
 */
export interface BrowserSession {
  /** Runs one action. A failure is a failed ActionResult with the runner's explanation, not an error. */
  readonly perform: (action: Action) => Effect.Effect<ActionResult, RunnerError>
  readonly look: () => Effect.Effect<PageLook, RunnerError>
  /** The viewport, with secret fields masked. None once the session has ended. */
  readonly screenshot: () => Effect.Effect<Option.Option<Uint8Array>, RunnerError>
}

/** What the person did in the recorder (docs/auto-tests.md §6.3). Click coordinates are CSS pixels in the viewport. */
export type RecorderInput =
  | { readonly _tag: "Click"; readonly x: number; readonly y: number }
  | { readonly _tag: "Type"; readonly text: string }
  | { readonly _tag: "Press"; readonly key: string }
  | { readonly _tag: "Select"; readonly option: string }
  | { readonly _tag: "GoTo"; readonly url: string }

/** What one input became. `ignored`: nothing to record (a click into a field, onto a dropdown, onto nothing). */
export interface RecordedStep {
  readonly status: "passed" | "failed" | "ignored"
  /** The script line, written by accessible name. */
  readonly line?: string
  readonly notes: ReadonlyArray<string>
  readonly error?: string
  /** A password was typed: the line uses {{secret.NAME}}, and the value should be saved as that secret. */
  readonly secret?: { readonly name: string }
  /** A dropdown was clicked: its options, to choose one with a Select input. */
  readonly selectOptions?: ReadonlyArray<string>
}

/** A live browser that records what a person does as script lines. Closed when its scope closes. */
export interface RecorderSession {
  readonly record: (input: RecorderInput) => Effect.Effect<RecordedStep, RunnerError>
  /** The viewport as a JPEG, for streaming. None once closed. */
  readonly frame: () => Effect.Effect<Option.Option<Uint8Array>, RunnerError>
  readonly viewport: () => Effect.Effect<{ readonly width: number; readonly height: number }, RunnerError>
}

export class BrowserRunner extends Context.Service<BrowserRunner, {
  /** Engines this runner can use; the auto test settings page offers these. */
  readonly browsers: ReadonlyArray<BrowserName>
  /** Runs at once on this runner; further runs wait their turn. */
  readonly maxConcurrentRuns: number
  /** Runs an auto test. Waits for a free slot when `maxConcurrentRuns` are already running. */
  readonly run: (script: AutoTestScript, options?: RunOptions) => Effect.Effect<AutoTestResult, RunnerError>
  /** Opens a fresh browser for step-by-step use. Takes one of the runner's slots until its scope closes. */
  readonly openSession: (options: SessionOptions) => Effect.Effect<BrowserSession, RunnerError, Scope.Scope>
  /**
   * Replaces the browser processes: runs from now on get fresh ones, and the
   * old ones close as soon as their runs end. For memory pressure and after a
   * browser stopped responding.
   */
  readonly recycle: Effect.Effect<void>
  /** Opens a fresh browser for recording. Takes one of the runner's slots until its scope closes. */
  readonly openRecorder: (options: SessionOptions) => Effect.Effect<RecorderSession, RunnerError, Scope.Scope>
}>()("ferrit/BrowserRunner") {}
