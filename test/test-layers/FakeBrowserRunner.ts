import { Effect, Layer } from "effect"
import { BrowserRunner, type RunOptions } from "../../src/application/autotest/BrowserRunner.ts"
import type { RunnerError } from "../../src/domain/errors.ts"
import type { AutoTestResult } from "../../src/domain/autotest/AutoTestResult.ts"
import type { AutoTestScript } from "../../src/domain/autotest/AutoTestScript.ts"

/** A passing result for `script`, every action passed. */
export const passedResult = (script: AutoTestScript, durationMs = 1234): AutoTestResult => ({
  status: "passed",
  browser: "chromium 1.0",
  startedAt: "2026-02-01T00:10:00.000Z",
  durationMs,
  steps: script.steps.map((step) => ({
    ...(step.title === undefined ? {} : { title: step.title }),
    line: step.line,
    status: "passed",
    actions: step.actions.map((a) => ({ line: a.line, description: a._tag, status: "passed" as const, durationMs: 1, notes: [] })),
  })),
  screenshots: [],
  consoleErrors: [],
  failedRequests: [],
})

/** A result failing at `line` with `error`, with a failure screenshot. */
export const failedResult = (line: number, error: string): AutoTestResult => ({
  status: "failed",
  browser: "chromium 1.0",
  startedAt: "2026-02-01T00:10:00.000Z",
  durationMs: 2000,
  failedLine: line,
  steps: [{ line: 1, status: "failed", actions: [{ line, description: "Click", status: "failed", durationMs: 2000, notes: [], error }] }],
  screenshots: [{ name: "failure", line, png: new Uint8Array([137, 80, 78, 71]) }],
  consoleErrors: [],
  failedRequests: [],
})

/** A BrowserRunner that records each run and answers with `respond`. */
export const makeFakeBrowserRunner = (
  respond: (script: AutoTestScript, options: RunOptions) => Effect.Effect<AutoTestResult, RunnerError>,
) => {
  const calls: Array<{ readonly script: AutoTestScript; readonly options: RunOptions }> = []
  const layer = Layer.succeed(
    BrowserRunner,
    BrowserRunner.of({
      browsers: ["chromium", "firefox", "webkit"],
      maxConcurrentRuns: 3,
      run: (script, options = {}) =>
        Effect.suspend(() => {
          calls.push({ script, options })
          return respond(script, options)
        }),
    }),
  )
  return { calls, layer }
}
