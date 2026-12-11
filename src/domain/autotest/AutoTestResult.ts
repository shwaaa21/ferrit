// What an auto test run produced (docs/auto-tests.md §5): per-step, per-action
// results with plain-English failures and notes, plus evidence. Pure data.

export type ActionStatus = "passed" | "failed" | "skipped"

export interface ActionResult {
  readonly line: number
  /** The action as a canonical script line (secrets shown as {{secret.NAME}}). */
  readonly description: string
  readonly status: ActionStatus
  readonly durationMs: number
  /** Things the runner did that the script didn't say, e.g. "3 links matched; used the first". */
  readonly notes: ReadonlyArray<string>
  /** Why it failed, in the script's own words. Present only when `status` is failed. */
  readonly error?: string
}

export interface StepResult {
  readonly title?: string
  readonly line: number
  readonly status: ActionStatus
  readonly actions: ReadonlyArray<ActionResult>
}

export interface Screenshot {
  /** `failure`, or the name given in `Take a screenshot called "…"`, or `line-<n>`. */
  readonly name: string
  readonly line: number
  readonly png: Uint8Array
}

export interface FailedRequest {
  readonly method: string
  readonly url: string
  /** HTTP status, or the network error when there was no response. */
  readonly outcome: string
}

export interface AutoTestResult {
  readonly status: "passed" | "failed"
  /** The engine and version that ran it, e.g. `chromium 159.0.8154.6`. */
  readonly browser?: string
  readonly startedAt: string
  readonly durationMs: number
  readonly steps: ReadonlyArray<StepResult>
  /** The failing action's line, when the run failed. */
  readonly failedLine?: number
  /** Where the browser was at the end (or at the failure). */
  readonly finalUrl?: string
  readonly finalTitle?: string
  readonly screenshots: ReadonlyArray<Screenshot>
  readonly consoleErrors: ReadonlyArray<string>
  readonly failedRequests: ReadonlyArray<FailedRequest>
  /** A WebM video of the run, kept only when it failed and video was asked for. */
  readonly video?: Uint8Array
}

/** Evidence lists are capped so a noisy page can't bloat a result. */
export const MAX_EVIDENCE_ITEMS = 50

/** The first failed action, if any. */
export const firstFailure = (result: AutoTestResult): ActionResult | undefined =>
  result.steps.flatMap((step) => step.actions).find((action) => action.status === "failed")

/** One line for an alert or a CLI: `Passed in 4.2s` / `Failed at line 7: …`. */
export const summarizeResult = (result: AutoTestResult): string => {
  const seconds = (result.durationMs / 1000).toFixed(1)
  if (result.status === "passed") return `Passed in ${seconds}s`
  const failure = firstFailure(result)
  return failure === undefined ? `Failed after ${seconds}s` : `Failed at line ${failure.line} after ${seconds}s: ${failure.error ?? "unknown error"}`
}
