import { assert, describe, it } from "vitest"
import { Story } from "@effect/ui/testing"
import { Router } from "@effect/ui"
import { Effect } from "effect"
import {
  CreateAutoTest,
  FinishRecording,
  NewAutoTestMessage,
  NewAutoTestPageNoDeps,
  PollAuthoringJob,
  SaveRecordedSecret,
  SendRecorderInput,
  StartAuthoringJob,
  StartRecording,
  StartTidyJob,
  STARTER_SCRIPT,
  StopAuthoringJob,
  WaitForFrame,
} from "./NewAutoTestPage.ts"
import { Redacted } from "effect"

const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

const options = { enabled: true, browsers: ["chromium", "webkit"] as const, devices: ["desktop", "mobile"] as const, maxConcurrentRuns: 2, secrets: true }

describe("NewAutoTestPage", () => {
  story("starts with a working starter script", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewAutoTestPageNoDeps, { teamId: "t1", tab: "script" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices] })
      assert.strictEqual(s.model.script, STARTER_SCRIPT)
    }))

  story("asks for a name, and for script problems to be fixed, before saving", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewAutoTestPageNoDeps, { teamId: "t1", tab: "script" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices] })
      s.send(NewAutoTestMessage.SubmittedAutoTest())
      assert.strictEqual(s.model.error, "Give the auto test a name (up to 80 characters).")
      s.send(NewAutoTestMessage.UpdatedName({ value: "Checkout" }))
      s.send(NewAutoTestMessage.UpdatedScript({ value: 'Go to https://shop.example.com\nClik "Pay"' }))
      s.send(NewAutoTestMessage.SubmittedAutoTest())
      assert.strictEqual(s.model.error, "Fix the problems on the Script tab first.")
    }))

  story("saves the auto test with its settings, and shows the server's problems if it refuses", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewAutoTestPageNoDeps, { teamId: "t1", tab: "script" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices] })
      s.send(NewAutoTestMessage.UpdatedName({ value: " Checkout " }))
      s.send(NewAutoTestMessage.SelectedBrowser({ value: "webkit" }))
      s.send(NewAutoTestMessage.SelectedDevice({ value: "mobile" }))
      s.send(NewAutoTestMessage.SelectedInterval({ value: 5 }))
      s.send(NewAutoTestMessage.SubmittedAutoTest()).expectExact(CreateAutoTest)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        teamId: "t1",
        name: "Checkout",
        script: STARTER_SCRIPT,
        intervalMinutes: 5,
        browser: "webkit",
        device: "mobile",
      })
      s.resolve(CreateAutoTest, NewAutoTestMessage.FailedCreateAutoTest({
        message: "Line 2: something the server disliked",
        issues: [{ line: 2, severity: "error", message: "Line 2: something the server disliked" }],
      }))
      assert.strictEqual(s.model.error, "Line 2: something the server disliked")
      assert.strictEqual(s.model.serverIssues.length, 1)
      s.send(NewAutoTestMessage.UpdatedScript({ value: STARTER_SCRIPT + "Reload\n" }))
      assert.strictEqual(s.model.serverIssues.length, 0)
    }))
})

const jobView = (overrides: Record<string, unknown> = {}) => ({
  id: "job-1",
  kind: "author",
  status: "running" as const,
  startedAt: "2026-12-11T10:00:00.000Z",
  events: [] as Array<{ seq: number; at: string; event: never }>,
  draft: "",
  ...overrides,
})

describe("NewAutoTestPage: Describe it", () => {
  story("checks the start page and goal before asking the AI", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewAutoTestPageNoDeps, { teamId: "t1", tab: "describe" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices], ai: true })
      s.send(NewAutoTestMessage.ClickedWriteIt())
      assert.strictEqual(s.model.describeError, "Enter the page to start on, e.g. https://shop.example.com.")
      s.send(NewAutoTestMessage.UpdatedStartUrl({ value: "https://shop.example.com" }))
      s.send(NewAutoTestMessage.ClickedWriteIt())
      assert.strictEqual(s.model.describeError, "Say what the auto test should check.")
    }))

  story("starts a job, follows its progress until it finishes, and uses the script", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewAutoTestPageNoDeps, { teamId: "t1", tab: "describe" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices], ai: true })
      s.send(NewAutoTestMessage.UpdatedStartUrl({ value: " https://shop.example.com " }))
      s.send(NewAutoTestMessage.UpdatedGoal({ value: "Log in with the test account" }))
      s.send(NewAutoTestMessage.ClickedWriteIt()).expectExact(StartAuthoringJob)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        teamId: "t1", startUrl: "https://shop.example.com", goal: "Log in with the test account", hints: "", browser: "chromium", device: "desktop",
      })
      s.resolve(StartAuthoringJob, NewAutoTestMessage.SucceededStartJob({ job: jobView() }))
      assert.deepStrictEqual(s.pending[0]?.command.args, { jobId: "job-1", after: 0, delayMs: 1000 })
      s.resolve(PollAuthoringJob, NewAutoTestMessage.PolledJob({
        job: jobView({
          events: [
            { seq: 1, at: "x", event: { _tag: "Note", text: "Opening the shop" } },
            { seq: 2, at: "x", event: { _tag: "LinePassed", line: "Go to https://shop.example.com", notes: [] } },
          ],
          draft: "Go to https://shop.example.com",
        }),
      }))
      assert.strictEqual(s.model.job?.events.length, 2)
      assert.deepStrictEqual(s.pending[0]?.command.args, { jobId: "job-1", after: 2, delayMs: 1000 })
      s.resolve(PollAuthoringJob, NewAutoTestMessage.PolledJob({
        job: jobView({
          status: "finished",
          events: [{ seq: 3, at: "x", event: { _tag: "Checking", attempt: 1 } }],
          draft: "Go to https://shop.example.com",
          result: {
            outcome: "ready",
            script: '# Log in\nGo to https://shop.example.com\nExpect to see "Welcome"',
            summary: "Checks the test account can log in.",
            assumptions: [],
            model: "claude-opus-5-5",
            usage: { turns: 3, inputTokens: 100, outputTokens: 10, cachedInputTokens: 0 },
          },
        }),
      }))
      assert.strictEqual(s.model.job?.status, "finished")
      assert.strictEqual(s.model.job?.events.length, 3)
      assert.strictEqual(s.pending.length, 0)
      s.send(NewAutoTestMessage.ClickedUseScript())
      s.resolve(Router.Push, "navigated")
      assert.strictEqual(s.model.script, '# Log in\nGo to https://shop.example.com\nExpect to see "Welcome"\n')
      assert.strictEqual(s.model.name, "The test account can log in")
    }))

  story("explains when the team needs to connect an AI provider first", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewAutoTestPageNoDeps, { teamId: "t1", tab: "describe" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices], ai: true })
      s.send(NewAutoTestMessage.UpdatedStartUrl({ value: "https://shop.example.com" }))
      s.send(NewAutoTestMessage.UpdatedGoal({ value: "Open the shop" }))
      s.send(NewAutoTestMessage.ClickedWriteIt())
      s.resolve(StartAuthoringJob, NewAutoTestMessage.FailedStartJob({ message: "This team hasn't connected an AI provider yet.", needsSetup: true }))
      assert.strictEqual(s.model.needsSetup, true)
      assert.strictEqual(s.model.job, null)
    }))

  story("stops a running job and keeps the draft to use", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewAutoTestPageNoDeps, { teamId: "t1", tab: "describe" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices], ai: true })
      s.send(NewAutoTestMessage.UpdatedStartUrl({ value: "https://shop.example.com" }))
      s.send(NewAutoTestMessage.UpdatedGoal({ value: "Open the shop" }))
      s.send(NewAutoTestMessage.ClickedWriteIt())
      s.resolve(StartAuthoringJob, NewAutoTestMessage.SucceededStartJob({ job: jobView() }))
      s.keepPending(PollAuthoringJob)
      s.send(NewAutoTestMessage.ClickedStopWriting())
      s.resolve(StopAuthoringJob, NewAutoTestMessage.PolledJob({ job: jobView({ status: "stopped", draft: "Go to https://shop.example.com" }) }))
      assert.strictEqual(s.model.job?.status, "stopped")
      // The poll that was already on its way says "running": it mustn't restart polling.
      s.resolve(PollAuthoringJob, NewAutoTestMessage.PolledJob({ job: jobView({ draft: "Go to https://shop.example.com" }) }))
      assert.strictEqual(s.model.job?.status, "stopped")
      assert.strictEqual(s.pending.length, 0)
      s.send(NewAutoTestMessage.ClickedUseScript())
      s.resolve(Router.Push, "navigated")
      assert.strictEqual(s.model.script, "Go to https://shop.example.com\n")
    }))
})

const recordingView = (lines: ReadonlyArray<string>, step: Record<string, unknown> = { status: "passed", notes: [] }) => ({
  id: "rec-1",
  viewport: { width: 1366, height: 768 },
  step: step as never,
  lines,
})

describe("NewAutoTestPage: Record it", () => {
  story("records clicks and typing, offers to save a typed password as a secret, and uses the lines", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewAutoTestPageNoDeps, { teamId: "t1", tab: "record" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices], ai: true })
      s.send(NewAutoTestMessage.UpdatedRecordUrl({ value: "https://shop.example.com" }))
      s.send(NewAutoTestMessage.ClickedStartRecording()).expectExact(StartRecording)
      s.resolve(StartRecording, NewAutoTestMessage.SucceededStartRecording({ view: recordingView(["Go to https://shop.example.com/"]) }))
      s.keepPending(WaitForFrame)
      s.send(NewAutoTestMessage.ClickedFrame({ x: 200, y: 120 })).expectHas(SendRecorderInput)
      assert.deepStrictEqual(s.pending.find((p) => p.command.args !== undefined && "input" in (p.command.args as object))?.command.args, { recordingId: "rec-1", input: { type: "click", x: 200, y: 120 } })
      s.resolve(SendRecorderInput, NewAutoTestMessage.SucceededRecorderInput({ view: recordingView(["Go to https://shop.example.com/", 'Click the link "Sign in"']) }))
      s.send(NewAutoTestMessage.UpdatedTyped({ value: "correct horse" }))
      s.send(NewAutoTestMessage.SubmittedTyped()).expectHas(SendRecorderInput)
      s.resolve(SendRecorderInput, NewAutoTestMessage.SucceededRecorderInput({
        view: recordingView(
          ["Go to https://shop.example.com/", 'Click the link "Sign in"', 'Type "{{secret.PASSWORD}}" into the field "Password"'],
          { status: "passed", line: 'Type "{{secret.PASSWORD}}" into the field "Password"', notes: [], secret: { name: "PASSWORD" } },
        ),
      }))
      assert.strictEqual(s.model.recording?.secretName, "PASSWORD")
      assert.strictEqual(Redacted.value(s.model.typed), "")
      s.send(NewAutoTestMessage.ClickedSaveRecordedSecret()).expectHas(SaveRecordedSecret)
      const saved = s.pending.find((p) => p.command.args !== undefined && "name" in (p.command.args as object))?.command.args as { name: string; value: Redacted.Redacted<string> }
      assert.strictEqual(saved.name, "PASSWORD")
      assert.strictEqual(Redacted.value(saved.value), "correct horse")
      s.resolve(SaveRecordedSecret, NewAutoTestMessage.SucceededSaveRecordedSecret({ name: "PASSWORD" }))
      s.send(NewAutoTestMessage.ClickedFinishRecording()).expectHas(FinishRecording)
      s.resolve(FinishRecording, NewAutoTestMessage.SucceededFinishRecording({ script: 'Go to https://shop.example.com/\nClick the link "Sign in"' }))
      assert.strictEqual(s.model.recording?.finished, true)
      // The frame timer stops once the recording is finished.
      s.resolve(WaitForFrame, NewAutoTestMessage.CompletedWaitForFrame({ recordingId: "rec-1" }))
      s.send(NewAutoTestMessage.ClickedUseRecording())
      s.resolve(Router.Push, "navigated")
      assert.strictEqual(s.model.script, 'Go to https://shop.example.com/\nClick the link "Sign in"\n')
    }))

  story("asks the AI to tidy a finished recording", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewAutoTestPageNoDeps, { teamId: "t1", tab: "record" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices], ai: true })
      s.send(NewAutoTestMessage.UpdatedRecordUrl({ value: "https://shop.example.com" }))
      s.send(NewAutoTestMessage.ClickedStartRecording())
      s.resolve(StartRecording, NewAutoTestMessage.SucceededStartRecording({ view: recordingView(["Go to https://shop.example.com/"]) }))
      s.keepPending(WaitForFrame)
      s.send(NewAutoTestMessage.ClickedFinishRecording())
      s.resolve(FinishRecording, NewAutoTestMessage.SucceededFinishRecording({ script: "Go to https://shop.example.com/" }))
      s.resolve(WaitForFrame, NewAutoTestMessage.CompletedWaitForFrame({ recordingId: "rec-1" }))
      s.send(NewAutoTestMessage.ClickedTidy()).expectHas(StartTidyJob)
      s.resolve(StartTidyJob, NewAutoTestMessage.SucceededStartJob({ job: jobView({ kind: "tidy" }) }))
      assert.strictEqual(s.model.tidyJob?.kind, "tidy")
      assert.strictEqual(s.model.job, null)
      s.resolve(PollAuthoringJob, NewAutoTestMessage.PolledJob({
        job: jobView({
          kind: "tidy",
          status: "finished",
          result: { outcome: "ready", script: "# Home\nGo to https://shop.example.com/\nExpect to see \"Shop\"", summary: "Checks the shop opens.", assumptions: [], model: "m", usage: { turns: 1, inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 } },
        }),
      }))
      s.send(NewAutoTestMessage.ClickedUseTidied())
      s.resolve(Router.Push, "navigated")
      assert.strictEqual(s.model.script, '# Home\nGo to https://shop.example.com/\nExpect to see "Shop"\n')
      assert.strictEqual(s.model.name, "The shop opens")
    }))
})
