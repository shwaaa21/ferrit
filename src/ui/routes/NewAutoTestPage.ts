import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Redacted, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { ApiError, ApiIssue } from "../api/client.ts"
import { BrowserNameSchema, createAutoTestMonitor, DeviceSchema } from "../api/autoTests.ts"
import { AutoTestOptionsQuery } from "../api/autoTestQueries.ts"
import { Monitors, TeamChecks } from "../api/queries.ts"
import { AppNavigation, AppRoute, NewAutoTestTab } from "../routes.ts"
import { PageTabs } from "../components/ui/tabs.ts"
import { Button } from "../components/ui/button.ts"
import { Card, CardContent } from "../components/ui/card.ts"
import { fieldStyles } from "../components/fieldStyles.ts"
import { ScriptEditor, scriptIssues } from "../components/autotest/ScriptEditor.ts"
import { AutoTestSettingsFields } from "../components/autotest/AutoTestSettingsFields.ts"
import {
  DescribeIt,
  DescribeJob,
  DescribeMessages,
  lastSeq,
  mergeJob,
  POLL_EVERY_MS,
  pollCommand,
  startCommand,
  stopCommand,
  type DescribeReplies,
} from "../components/autotest/DescribeIt.ts"
import {
  finishRecordingCommand,
  RecordIt,
  Recording,
  RecordMessages,
  recorderInputCommand,
  recordingFrom,
  saveSecretCommand,
  startRecordingCommand,
  startTidyCommand,
  waitForFrameCommand,
  type RecordReplies,
} from "../components/autotest/RecordIt.ts"

// /auto-tests/new: describe the auto test and let the AI write it (Describe
// tab), or write (or paste) its script on the Script tab; pick how it runs on
// the Settings tab; save. The script is checked as you type; the server checks
// it again on save.

export const STARTER_SCRIPT = `# Open the home page
Go to https://shop.example.com
Expect the title to contain "Shop"

# Search for something
Type "running shoes" into "Search"
Press Enter
Expect to see "results"
`

export const AUTO_TEST_INTERVALS: ReadonlyArray<number> = [5, 15, 30, 60]

export const NewAutoTestMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  UpdatedScript: { value: Schema.String },
  SelectedBrowser: { value: BrowserNameSchema },
  SelectedDevice: { value: DeviceSchema },
  SelectedInterval: { value: Schema.Number },
  SubmittedAutoTest: {},
  SucceededCreateAutoTest: { id: Schema.String },
  FailedCreateAutoTest: { message: Schema.String, issues: Schema.Array(ApiIssue) },
  UpdatedStartUrl: { value: Schema.String },
  UpdatedGoal: { value: Schema.String },
  UpdatedHints: { value: Schema.String },
  ClickedWriteIt: {},
  ClickedStopWriting: {},
  ClickedUseScript: {},
  ClickedStartOver: {},
  ...DescribeMessages,
  UpdatedRecordUrl: { value: Schema.String },
  ClickedStartRecording: {},
  ClickedFrame: { x: Schema.Number, y: Schema.Number },
  UpdatedTyped: { value: Schema.String },
  SubmittedTyped: {},
  ClickedKey: { key: Schema.String },
  ClickedOption: { option: Schema.String },
  ClickedSaveRecordedSecret: {},
  ClickedFinishRecording: {},
  ClickedUseRecording: {},
  ClickedTidy: {},
  ClickedUseTidied: {},
  ClickedStopTidy: {},
  ClickedDiscardRecording: {},
  FailedStartTidy: { message: Schema.String, needsSetup: Schema.Boolean },
  ...RecordMessages,
})
export type NewAutoTestMessage = typeof NewAutoTestMessage.Type

const replies: DescribeReplies<NewAutoTestMessage> = {
  started: (job) => NewAutoTestMessage.SucceededStartJob({ job }),
  startFailed: (message, needsSetup) => NewAutoTestMessage.FailedStartJob({ message, needsSetup }),
  polled: (job) => NewAutoTestMessage.PolledJob({ job }),
  pollFailed: (message) => NewAutoTestMessage.FailedPollJob({ message }),
}

const recordReplies: RecordReplies<NewAutoTestMessage> = {
  started: (view) => NewAutoTestMessage.SucceededStartRecording({ view }),
  startFailed: (message) => NewAutoTestMessage.FailedStartRecording({ message }),
  recorded: (view) => NewAutoTestMessage.SucceededRecorderInput({ view }),
  recordFailed: (message) => NewAutoTestMessage.FailedRecorderInput({ message }),
  frameDue: (recordingId) => NewAutoTestMessage.CompletedWaitForFrame({ recordingId }),
  finished: (script) => NewAutoTestMessage.SucceededFinishRecording({ script }),
  finishFailed: (message) => NewAutoTestMessage.FailedFinishRecording({ message }),
  secretSaved: (name) => NewAutoTestMessage.SucceededSaveRecordedSecret({ name }),
  secretFailed: (message) => NewAutoTestMessage.FailedSaveRecordedSecret({ message }),
  tidyStarted: (job) => NewAutoTestMessage.SucceededStartJob({ job }),
  tidyFailed: (message, needsSetup) => NewAutoTestMessage.FailedStartTidy({ message, needsSetup }),
}

export class StartRecording extends Command.Service<StartRecording>()("autotests/StartRecording", {
  args: { teamId: Schema.String, startUrl: Schema.String, browser: Schema.String, device: Schema.String },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(startRecordingCommand(recordReplies))
}

const RecorderInputSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("click"), x: Schema.Number, y: Schema.Number }),
  Schema.Struct({ type: Schema.Literal("type"), text: Schema.Redacted(Schema.String) }),
  Schema.Struct({ type: Schema.Literal("press"), key: Schema.String }),
  Schema.Struct({ type: Schema.Literal("select"), option: Schema.String }),
])

/** Sends one click, text, key or option to the recorder. Typed text stays Redacted in the log. */
export class SendRecorderInput extends Command.Service<SendRecorderInput>()("autotests/SendRecorderInput", {
  args: { recordingId: Schema.String, input: RecorderInputSchema },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(({ recordingId, input }) =>
    recorderInputCommand(recordReplies)({ recordingId, input: input.type === "type" ? { type: "type", text: Redacted.value(input.text) } : input })
  )
}

export class WaitForFrame extends Command.Service<WaitForFrame>()("autotests/WaitForFrame", {
  args: { recordingId: Schema.String },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(waitForFrameCommand(recordReplies))
}

export class FinishRecording extends Command.Service<FinishRecording>()("autotests/FinishRecording", {
  args: { recordingId: Schema.String },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(finishRecordingCommand(recordReplies))
}

export class SaveRecordedSecret extends Command.Service<SaveRecordedSecret>()("autotests/SaveRecordedSecret", {
  args: { teamId: Schema.String, name: Schema.String, value: Schema.Redacted(Schema.String) },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(({ teamId, name, value }) => saveSecretCommand(recordReplies)({ teamId, name, value: Redacted.value(value) }))
}

export class StartTidyJob extends Command.Service<StartTidyJob>()("autotests/StartTidyJob", {
  args: { teamId: Schema.String, draft: Schema.String, browser: Schema.String, device: Schema.String },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(startTidyCommand(recordReplies))
}

/** Starts the AI writing an auto test from the description. */
export class StartAuthoringJob extends Command.Service<StartAuthoringJob>()("autotests/StartAuthoringJob", {
  args: { teamId: Schema.String, startUrl: Schema.String, goal: Schema.String, hints: Schema.String, browser: Schema.String, device: Schema.String },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(startCommand(replies))
}

/** Fetches the job's progress after a short wait. */
export class PollAuthoringJob extends Command.Service<PollAuthoringJob>()("autotests/PollAuthoringJob", {
  args: { jobId: Schema.String, after: Schema.Number, delayMs: Schema.Number },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(pollCommand(replies))
}

export class StopAuthoringJob extends Command.Service<StopAuthoringJob>()("autotests/StopAuthoringJob", {
  args: { jobId: Schema.String },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(stopCommand(replies))
}

/** A name from the AI's summary, for when the person hasn't typed one. */
const nameFrom = (summary: string | undefined, goal: string): string => {
  const source = (summary ?? "").trim() || goal.trim()
  const first = source.split(/(?<=[.!?])\s/)[0] ?? source
  const clean = first.replace(/^(checks?|verif(y|ies)|tests?)\s+(that\s+)?/i, "").replace(/[.!?]+$/, "")
  const name = clean.charAt(0).toUpperCase() + clean.slice(1)
  return name.length > 80 ? `${name.slice(0, 79)}…` : name
}

/** Creates the auto test; the team's monitor list refreshes. */
export class CreateAutoTest extends Command.Service<CreateAutoTest>()("autotests/CreateAutoTest", {
  args: {
    teamId: Schema.String,
    name: Schema.String,
    script: Schema.String,
    intervalMinutes: Schema.Number,
    browser: BrowserNameSchema,
    device: DeviceSchema,
  },
  success: NewAutoTestMessage,
}) {
  static readonly layer = this.toLayer(({ teamId, name, script, intervalMinutes, browser, device }) =>
    Effect.tryPromise({
      try: () => createAutoTestMonitor(teamId, { name, script, intervalMinutes, autoTestSettings: { browser, device } }),
      catch: (cause) => cause instanceof ApiError ? cause : new ApiError({ status: 0, message: "Failed to create the auto test" }),
    }).pipe(
      Effect.tap(() => Effect.all([Monitors.invalidate({ teamId }), TeamChecks.invalidate()])),
      Effect.match({
        onSuccess: (monitor) => NewAutoTestMessage.SucceededCreateAutoTest({ id: monitor.id }),
        onFailure: (error) => NewAutoTestMessage.FailedCreateAutoTest({ message: error.message, issues: error.issues ?? [] }),
      }),
    )
  )
}

const styles = stylex.create({
  form: { display: "flex", flexDirection: "column", gap: 18, paddingTop: 20 },
  row: { display: "flex", flexWrap: "wrap", gap: 16 },
  intro: { margin: 0, fontSize: "0.875rem", color: tokens.fgMuted, maxWidth: 720 },
  actions: { display: "flex", alignItems: "center", gap: 12 },
  cancel: { fontSize: "0.875rem", color: tokens.fgMuted },
  narrowField: { minWidth: 160 },
})

export const NewAutoTestPageNoDeps = Html.component({
  name: "NewAutoTestPage",
  props: Schema.Struct({ teamId: Schema.String, tab: NewAutoTestTab }),
  model: Schema.Struct({
    name: Schema.String,
    script: Schema.String,
    browser: BrowserNameSchema,
    device: DeviceSchema,
    intervalMinutes: Schema.Number,
    error: Schema.NullOr(Schema.String),
    serverIssues: Schema.Array(ApiIssue),
    startUrl: Schema.String,
    goal: Schema.String,
    hints: Schema.String,
    job: Schema.NullOr(DescribeJob),
    describeError: Schema.NullOr(Schema.String),
    needsSetup: Schema.Boolean,
    recordUrl: Schema.String,
    recording: Schema.NullOr(Recording),
    typed: Schema.Redacted(Schema.String),
    /** The text last sent, kept to save as a secret if it went into a password field. */
    lastTyped: Schema.Redacted(Schema.String),
    recordError: Schema.NullOr(Schema.String),
    secretSaved: Schema.NullOr(Schema.String),
    tidyJob: Schema.NullOr(DescribeJob),
  }),
  message: NewAutoTestMessage,
  queries: { options: { query: AutoTestOptionsQuery, args: () => ({}) } },
}).make({
  init: () => ({
    name: "",
    script: STARTER_SCRIPT,
    browser: "chromium" as const,
    device: "desktop" as const,
    intervalMinutes: 15,
    error: null,
    serverIssues: [],
    startUrl: "",
    goal: "",
    hints: "",
    job: null,
    describeError: null,
    needsSetup: false,
    recordUrl: "",
    recording: null,
    typed: Redacted.make(""),
    lastTyped: Redacted.make(""),
    recordError: null,
    secretSaved: null,
    tidyJob: null,
  }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    UpdatedScript: ($, { value }) => $.evolve({ script: value, serverIssues: [] }),
    SelectedBrowser: ($, { value }) => $.evolve({ browser: value }),
    SelectedDevice: ($, { value }) => $.evolve({ device: value }),
    SelectedInterval: ($, { value }) => $.evolve({ intervalMinutes: value }),
    SubmittedAutoTest: ($) => {
      const name = $.model.name.trim()
      if (name === "" || name.length > 80) return $.evolve({ error: "Give the auto test a name (up to 80 characters)." })
      if (scriptIssues($.model.script).some((issue) => issue.severity === "error")) {
        return $.evolve({ error: "Fix the problems on the Script tab first." })
      }
      return $.evolve({ error: null }).run(CreateAutoTest.make({
        teamId: $.props.teamId,
        name,
        script: $.model.script,
        intervalMinutes: $.model.intervalMinutes,
        browser: $.model.browser,
        device: $.model.device,
      }))
    },
    SucceededCreateAutoTest: ($, { id }) => $.run(AppNavigation.Monitor.push({ params: { id } }).pipe(Command.asNoop)),
    FailedCreateAutoTest: ($, { message, issues }) => $.evolve({ error: message, serverIssues: issues }),
    UpdatedStartUrl: ($, { value }) => $.evolve({ startUrl: value }),
    UpdatedGoal: ($, { value }) => $.evolve({ goal: value }),
    UpdatedHints: ($, { value }) => $.evolve({ hints: value }),
    ClickedWriteIt: ($) => {
      const startUrl = $.model.startUrl.trim()
      if (!/^https?:\/\/\S+$/i.test(startUrl)) return $.evolve({ describeError: "Enter the page to start on, e.g. https://shop.example.com.", needsSetup: false })
      if ($.model.goal.trim().length < 5) return $.evolve({ describeError: "Say what the auto test should check.", needsSetup: false })
      return $.evolve({ describeError: null, needsSetup: false }).run(StartAuthoringJob.make({
        teamId: $.props.teamId,
        startUrl,
        goal: $.model.goal.trim(),
        hints: $.model.hints.trim(),
        browser: $.model.browser,
        device: $.model.device,
      }))
    },
    SucceededStartJob: ($, { job }) =>
      (job.kind === "tidy" ? $.evolve({ tidyJob: mergeJob(null, job), recordError: null }) : $.evolve({ job: mergeJob(null, job) }))
        .run(PollAuthoringJob.make({ jobId: job.id, after: 0, delayMs: POLL_EVERY_MS })),
    FailedStartJob: ($, { message, needsSetup }) => $.evolve({ describeError: message, needsSetup }),
    PolledJob: ($, { job }) => {
      if ($.model.tidyJob !== null && $.model.tidyJob.id === job.id) {
        const merged = mergeJob($.model.tidyJob, job)
        const next = $.evolve({ tidyJob: merged })
        return merged.status === "running" ? next.run(PollAuthoringJob.make({ jobId: job.id, after: lastSeq(merged), delayMs: POLL_EVERY_MS })) : next
      }
      if ($.model.job === null || $.model.job.id !== job.id) return $.model
      const merged = mergeJob($.model.job, job)
      const next = $.evolve({ job: merged, describeError: null })
      return merged.status === "running" ? next.run(PollAuthoringJob.make({ jobId: job.id, after: lastSeq(merged), delayMs: POLL_EVERY_MS })) : next
    },
    FailedPollJob: ($, { message }) => $.evolve({ describeError: message }),
    ClickedStopWriting: ($) => $.model.job === null ? $.model : $.run(StopAuthoringJob.make({ jobId: $.model.job.id })),
    ClickedUseScript: ($) => {
      const job = $.model.job
      if (job === null) return $.model
      const script = (job.result?.script ?? job.draft).trim()
      if (script === "") return $.model
      return $.evolve({
        script: `${script}\n`,
        serverIssues: [],
        name: $.model.name.trim() === "" ? nameFrom(job.result?.summary, $.model.goal) : $.model.name,
      }).run(AppNavigation.NewAutoTest.push({ search: { tab: "script" } }).pipe(Command.asNoop))
    },
    ClickedStartOver: ($) => $.evolve({ job: null, describeError: null, needsSetup: false }),

    // --- Record it ---------------------------------------------------------------
    UpdatedRecordUrl: ($, { value }) => $.evolve({ recordUrl: value }),
    ClickedStartRecording: ($) => {
      const startUrl = ($.model.recordUrl.trim() || $.model.startUrl.trim())
      if (!/^https?:\/\/\S+$/i.test(startUrl)) return $.evolve({ recordError: "Enter the page to start on, e.g. https://shop.example.com." })
      return $.evolve({ recordError: null, secretSaved: null, tidyJob: null })
        .run(StartRecording.make({ teamId: $.props.teamId, startUrl, browser: $.model.browser, device: $.model.device }))
    },
    SucceededStartRecording: ($, { view }) =>
      $.evolve({ recording: recordingFrom(view, null) }).run(WaitForFrame.make({ recordingId: view.id })),
    FailedStartRecording: ($, { message }) => $.evolve({ recordError: message }),
    CompletedWaitForFrame: ($, { recordingId }) => {
      const recording = $.model.recording
      if (recording === null || recording.id !== recordingId || recording.finished) return $.model
      return $.evolve({ recording: { ...recording, frame: recording.frame + 1 } }).run(WaitForFrame.make({ recordingId }))
    },
    ClickedFrame: ($, { x, y }) =>
      $.model.recording === null || $.model.recording.finished
        ? $.model
        : $.evolve({ recordError: null }).run(SendRecorderInput.make({ recordingId: $.model.recording.id, input: { type: "click", x, y } })),
    UpdatedTyped: ($, { value }) => $.evolve({ typed: Redacted.make(value) }),
    SubmittedTyped: ($) => {
      if ($.model.recording === null || Redacted.value($.model.typed) === "") return $.model
      return $.evolve({ lastTyped: $.model.typed, recordError: null })
        .run(SendRecorderInput.make({ recordingId: $.model.recording.id, input: { type: "type", text: $.model.typed } }))
    },
    ClickedKey: ($, { key }) =>
      $.model.recording === null ? $.model : $.run(SendRecorderInput.make({ recordingId: $.model.recording.id, input: { type: "press", key } })),
    ClickedOption: ($, { option }) =>
      $.model.recording === null ? $.model : $.run(SendRecorderInput.make({ recordingId: $.model.recording.id, input: { type: "select", option } })),
    SucceededRecorderInput: ($, { view }) => {
      const recording = $.model.recording
      if (recording === null || recording.id !== view.id) return $.model
      const typedNow = view.step.status === "passed" && view.step.line?.startsWith("Type ") === true
      return $.evolve({ recording: { ...recordingFrom(view, recording), frame: recording.frame + 1 }, ...(typedNow ? { typed: Redacted.make("") } : {}) })
    },
    FailedRecorderInput: ($, { message }) => $.evolve({ recordError: message }),
    ClickedSaveRecordedSecret: ($) => {
      const name = $.model.recording?.secretName
      if (name === null || name === undefined) return $.model
      return $.run(SaveRecordedSecret.make({ teamId: $.props.teamId, name, value: $.model.lastTyped }))
    },
    SucceededSaveRecordedSecret: ($, { name }) => $.evolve({ secretSaved: name, lastTyped: Redacted.make("") }),
    FailedSaveRecordedSecret: ($, { message }) => $.evolve({ recordError: message }),
    ClickedFinishRecording: ($) => $.model.recording === null ? $.model : $.run(FinishRecording.make({ recordingId: $.model.recording.id })),
    SucceededFinishRecording: ($, { script }) =>
      $.model.recording === null
        ? $.model
        : $.evolve({ recording: { ...$.model.recording, finished: true, lines: script === "" ? [] : script.split("\n"), selectOptions: [] } }),
    FailedFinishRecording: ($, { message }) => $.evolve({ recordError: message }),
    ClickedUseRecording: ($) => {
      const lines = $.model.recording?.lines ?? []
      if (lines.length === 0) return $.model
      return $.evolve({ script: `${lines.join("\n")}\n`, serverIssues: [] })
        .run(AppNavigation.NewAutoTest.push({ search: { tab: "script" } }).pipe(Command.asNoop))
    },
    ClickedTidy: ($) => {
      const lines = $.model.recording?.lines ?? []
      if (lines.length === 0) return $.model
      return $.evolve({ recordError: null }).run(StartTidyJob.make({ teamId: $.props.teamId, draft: lines.join("\n"), browser: $.model.browser, device: $.model.device }))
    },
    FailedStartTidy: ($, { message, needsSetup }) =>
      $.evolve({ recordError: needsSetup ? `${message} An admin can connect one in Settings → AI.` : message }),
    ClickedUseTidied: ($) => {
      const job = $.model.tidyJob
      const script = (job?.result?.script ?? job?.draft ?? "").trim()
      if (script === "") return $.model
      return $.evolve({ script: `${script}\n`, serverIssues: [], name: $.model.name.trim() === "" && job?.result?.summary !== undefined ? nameFrom(job.result.summary, "") : $.model.name })
        .run(AppNavigation.NewAutoTest.push({ search: { tab: "script" } }).pipe(Command.asNoop))
    },
    ClickedStopTidy: ($) => $.model.tidyJob === null ? $.model : $.run(StopAuthoringJob.make({ jobId: $.model.tidyJob.id })),
    ClickedDiscardRecording: ($) => $.evolve({ recording: null, tidyJob: null, recordError: null, secretSaved: null }),
  },
  view: (h, model) => {
    const options = h.queries.options
    const offered = AsyncResult.isSuccess(options) ? options.value : undefined
    const saving = h.isRunning(CreateAutoTest)
    const errors = scriptIssues(model.script).filter((issue) => issue.severity === "error").length + model.serverIssues.length
    const tab = h.props.tab
    return Card(h).children(
      CardContent(h).children(
        sx(h.form.attr("novalidate", "true").attr("aria-label", "New auto test").on("submit", () => NewAutoTestMessage.SubmittedAutoTest()), styles.form).children(
          tab === "describe" || tab === "record"
            ? null
            : sx(h.p, styles.intro).children(
              "Describe what a customer does, one line per action, the way you'd write it in a bug report. ",
              "Ferrit runs it in a real browser on a schedule and tells you which line broke and why.",
            ),
          offered !== undefined && !offered.enabled
            ? sx(h.p.attr("role", "alert"), fieldStyles.error).children("This server has no browser runner, so auto tests won't run until one is set up.")
            : null,
          sx(h.label, fieldStyles.label).children(
            "Name",
            sx(h.input.attr("name", "name").attr("maxlength", "80").attr("placeholder", "Checkout").value(model.name)
              .on("input", (payload) => NewAutoTestMessage.UpdatedName({ value: payload.value })), fieldStyles.input),
          ),
          h.div.children(
            PageTabs(h, {
              label: "Auto test sections",
              active: tab,
              tabs: [
                { id: "describe", label: "Describe it", href: AppRoute.NewAutoTest.href({ search: { tab: "describe" } }) },
                { id: "record", label: "Record it", href: AppRoute.NewAutoTest.href({ search: { tab: "record" } }) },
                { id: "script", label: "Script", href: AppRoute.NewAutoTest.href({ search: { tab: "script" } }), ...(errors > 0 ? { badge: `${errors} to fix` } : {}) },
                { id: "settings", label: "Settings", href: AppRoute.NewAutoTest.href({ search: { tab: "settings" } }) },
              ],
            }),
            tab === "describe"
              ? DescribeIt(h, {
                startUrl: model.startUrl,
                goal: model.goal,
                hints: model.hints,
                job: model.job,
                error: model.describeError,
                needsSetup: model.needsSetup,
                available: offered === undefined || offered.ai !== false,
                starting: h.isRunning(StartAuthoringJob),
              }, {
                onStartUrl: (value) => NewAutoTestMessage.UpdatedStartUrl({ value }),
                onGoal: (value) => NewAutoTestMessage.UpdatedGoal({ value }),
                onHints: (value) => NewAutoTestMessage.UpdatedHints({ value }),
                onStart: () => NewAutoTestMessage.ClickedWriteIt(),
                onStop: () => NewAutoTestMessage.ClickedStopWriting(),
                onUse: () => NewAutoTestMessage.ClickedUseScript(),
                onStartOver: () => NewAutoTestMessage.ClickedStartOver(),
              })
              : tab === "record"
              ? RecordIt(h, {
                startUrl: model.recordUrl === "" ? model.startUrl : model.recordUrl,
                recording: model.recording,
                typed: Redacted.value(model.typed),
                error: model.recordError,
                needsSetup: false,
                available: offered === undefined || offered.enabled,
                aiAvailable: offered === undefined || offered.ai !== false,
                busy: h.isRunning(StartRecording) || h.isRunning(SendRecorderInput) || h.isRunning(FinishRecording) || h.isRunning(StartTidyJob),
                secretSaved: model.secretSaved,
                job: model.tidyJob,
              }, {
                onStartUrl: (value) => NewAutoTestMessage.UpdatedRecordUrl({ value }),
                onStart: () => NewAutoTestMessage.ClickedStartRecording(),
                onFrame: (x, y) => NewAutoTestMessage.ClickedFrame({ x, y }),
                onTyped: (value) => NewAutoTestMessage.UpdatedTyped({ value }),
                onType: () => NewAutoTestMessage.SubmittedTyped(),
                onKey: (key) => NewAutoTestMessage.ClickedKey({ key }),
                onOption: (option) => NewAutoTestMessage.ClickedOption({ option }),
                onSaveSecret: () => NewAutoTestMessage.ClickedSaveRecordedSecret(),
                onFinish: () => NewAutoTestMessage.ClickedFinishRecording(),
                onUseRecording: () => NewAutoTestMessage.ClickedUseRecording(),
                onTidy: () => NewAutoTestMessage.ClickedTidy(),
                onStop: () => NewAutoTestMessage.ClickedStopTidy(),
                onDiscard: () => NewAutoTestMessage.ClickedDiscardRecording(),
                tidy: {
                  onUse: () => NewAutoTestMessage.ClickedUseTidied(),
                  onStartOver: () => NewAutoTestMessage.ClickedDiscardRecording(),
                },
              })
              : tab === "script"
              ? ScriptEditor(h, {
                name: "script",
                value: model.script,
                onInput: (value) => NewAutoTestMessage.UpdatedScript({ value }),
                serverIssues: model.serverIssues,
              })
              : AutoTestSettingsFields(h, {
                browsers: offered?.browsers ?? ["chromium"],
                browser: model.browser,
                device: model.device,
                intervalMinutes: model.intervalMinutes,
                intervals: AUTO_TEST_INTERVALS,
                onBrowser: (value) => NewAutoTestMessage.SelectedBrowser({ value }),
                onDevice: (value) => NewAutoTestMessage.SelectedDevice({ value }),
                onInterval: (value) => NewAutoTestMessage.SelectedInterval({ value }),
              }),
          ),
          model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
          sx(h.div, styles.actions).children(
            Button(h, { type: "submit", disabled: saving }).children(saving ? "Saving…" : "Save auto test"),
            sx(h.a.attr("href", AppRoute.Monitors.href()), styles.cancel).children("Cancel"),
          ),
        ),
      ),
    )
  },
})

export const NewAutoTestPage = Component.provide(NewAutoTestPageNoDeps, [
  CreateAutoTest.layer,
  StartAuthoringJob.layer,
  PollAuthoringJob.layer,
  StopAuthoringJob.layer,
  StartRecording.layer,
  SendRecorderInput.layer,
  WaitForFrame.layer,
  FinishRecording.layer,
  SaveRecordedSecret.layer,
  StartTidyJob.layer,
  AutoTestOptionsQuery.layer,
])
