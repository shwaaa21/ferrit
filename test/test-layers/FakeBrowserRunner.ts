import { Effect, Layer, Option } from "effect"
import { BrowserRunner, type PageLook, type RecordedStep, type RecorderInput, type RunOptions, type SessionOptions } from "../../src/application/autotest/BrowserRunner.ts"
import type { RunnerError } from "../../src/domain/errors.ts"
import type { ActionResult, AutoTestResult } from "../../src/domain/autotest/AutoTestResult.ts"
import type { Action, AutoTestScript } from "../../src/domain/autotest/AutoTestScript.ts"
import { describeAction } from "../../src/domain/autotest/parseAutoTestScript.ts"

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

/** How a fake live session answers: `undefined` passes the action, a string fails it with that error. */
export interface FakeSessionScript {
  readonly perform?: (action: Action) => string | undefined
  readonly look?: () => PageLook
}

export const fakePage: PageLook = { url: "https://shop.example.com/", title: "Shop", snapshot: '- link "Sign in"\n- button "Search"' }

/** A BrowserRunner that records each run and answers with `respond`; live sessions follow `session`. */
export const makeFakeBrowserRunner = (
  respond: (script: AutoTestScript, options: RunOptions) => Effect.Effect<AutoTestResult, RunnerError>,
  session: FakeSessionScript = {},
) => {
  const calls: Array<{ readonly script: AutoTestScript; readonly options: RunOptions }> = []
  /** How often `recycle` was asked for. */
  const recycled = { count: 0 }
  /** Every recorder opened, with its inputs and whether it was closed. */
  const recorders: Array<{ readonly options: SessionOptions; readonly inputs: Array<RecorderInput>; closed: boolean }> = []
  /** Every session opened, with the actions it ran and whether it was closed. */
  const sessions: Array<{ readonly options: SessionOptions; readonly performed: Array<Action>; closed: boolean }> = []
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
      recycle: Effect.sync(() => { recycled.count++ }),
      openSession: (options) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const record = { options, performed: [] as Array<Action>, closed: false }
            sessions.push(record)
            return record
          }),
          (record) => Effect.sync(() => { record.closed = true }),
        ).pipe(Effect.map((record) => ({
          perform: (action: Action) =>
            Effect.sync((): ActionResult => {
              record.performed.push(action)
              const error = session.perform?.(action)
              const base = { line: action.line, description: describeAction(action), durationMs: 5, notes: [] }
              return error === undefined ? { ...base, status: "passed" } : { ...base, status: "failed", error }
            }),
          look: () => Effect.sync(() => session.look?.() ?? fakePage),
          screenshot: () => Effect.succeed(Option.some(new Uint8Array([137, 80, 78, 71]))),
        }))),
      // A recorder that writes each input as a line; the real one is tested against Chromium.
      openRecorder: (options) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const record = { options, inputs: [] as Array<RecorderInput>, closed: false }
            recorders.push(record)
            return record
          }),
          (record) => Effect.sync(() => { record.closed = true }),
        ).pipe(Effect.map((record) => ({
          record: (input: RecorderInput) =>
            Effect.sync((): RecordedStep => {
              record.inputs.push(input)
              switch (input._tag) {
                case "GoTo": return { status: "passed", line: `Go to ${input.url}`, notes: [] }
                case "Click": return { status: "passed", line: `Click css "#at-${input.x}-${input.y}"`, notes: [] }
                case "Type": return { status: "passed", line: `Type "${input.text}" into "Field"`, notes: [] }
                case "Press": return { status: "passed", line: `Press ${input.key}`, notes: [] }
                case "Select": return { status: "failed", notes: [], error: "Click the dropdown first." }
              }
            }),
          frame: () => Effect.succeed(Option.some(new Uint8Array([255, 216, 255]))),
          viewport: () => Effect.succeed({ width: 1366, height: 768 }),
        }))),
    }),
  )
  return { calls, sessions, recorders, recycled, layer }
}
