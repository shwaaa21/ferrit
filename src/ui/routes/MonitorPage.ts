import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { ApiError, ApiIssue } from "../api/client.ts"
import { AutoTestSettingsSchema, BrowserNameSchema, deleteMonitor, DeviceSchema, runCheckNow, updateMonitor, type CheckRow, type MonitorDetail, type MonitorPatch } from "../api/autoTests.ts"
import { CheckHistory, AutoTestOptionsQuery, AutoTestRunQuery, MonitorDetailQuery } from "../api/autoTestQueries.ts"
import { Monitors, TeamChecks } from "../api/queries.ts"
import { AppNavigation, AppRoute, MonitorTab } from "../routes.ts"
import { Button } from "../components/ui/button.ts"
import { Badge } from "../components/ui/badge.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card.ts"
import { PageTabs } from "../components/ui/tabs.ts"
import { StatusBadge } from "../components/StatusBadge.ts"
import { fieldStyles } from "../components/fieldStyles.ts"
import { ScriptEditor, scriptIssues } from "../components/autotest/ScriptEditor.ts"
import { AutoTestSettingsFields } from "../components/autotest/AutoTestSettingsFields.ts"
import { AutoTestRunView } from "../components/autotest/AutoTestRunView.ts"
import { DescribeJob, DescribeMessages, lastSeq, mergeJob, POLL_EVERY_MS, pollCommand, stopCommand, type DescribeReplies } from "../components/autotest/DescribeIt.ts"
import { FixPanel, startFixCommand } from "../components/autotest/FixIt.ts"
import { TriageCard } from "../components/autotest/TriageCard.ts"
import { ScriptHistory } from "../components/autotest/ScriptHistory.ts"
import { AlertSettings } from "../components/autotest/AlertSettings.ts"
import { AUTO_TEST_INTERVALS } from "./NewAutoTestPage.ts"

// /monitors/:id — one monitor, HTTP or auto test, in tabs: Overview, Runs
// (Checks for HTTP), Script (auto tests) and Settings. The tab and the chosen run
// are in the URL (?tab=runs&check=…); "Run now" is always in the header.

export const HTTP_INTERVALS: ReadonlyArray<number> = [1, 5, 15, 30, 60]

export const MonitorPageMessage = UiSchema.TaggedEnum({
  ClickedRunNow: {},
  SucceededRunCheck: { checkId: Schema.String },
  FailedRunCheck: { message: Schema.String },
  ClickedEditScript: {},
  ClickedCancelScript: {},
  UpdatedDraftScript: { value: Schema.String },
  ClickedSaveScript: {},
  UpdatedDraftName: { value: Schema.String },
  UpdatedDraftUrl: { value: Schema.String },
  SelectedDraftBrowser: { value: BrowserNameSchema },
  SelectedDraftDevice: { value: DeviceSchema },
  SelectedDraftInterval: { value: Schema.Number },
  ClickedSaveSettings: {},
  ClickedResetSettings: {},
  SucceededSaveMonitor: {},
  FailedSaveMonitor: { message: Schema.String, issues: Schema.Array(ApiIssue) },
  ClickedPauseToggle: {},
  ClickedDelete: {},
  ClickedCancelDelete: {},
  ClickedConfirmDelete: {},
  SucceededDeleteMonitor: {},
  FailedDeleteMonitor: { message: Schema.String },
  ClickedSuggestFix: { checkId: Schema.String },
  ClickedStopFix: {},
  ClickedApplyFix: {},
  ClickedDismissFix: {},
  ...DescribeMessages,
})
export type MonitorPageMessage = typeof MonitorPageMessage.Type

const fixReplies: DescribeReplies<MonitorPageMessage> = {
  started: (job) => MonitorPageMessage.SucceededStartJob({ job }),
  startFailed: (message, needsSetup) => MonitorPageMessage.FailedStartJob({ message, needsSetup }),
  polled: (job) => MonitorPageMessage.PolledJob({ job }),
  pollFailed: (message) => MonitorPageMessage.FailedPollJob({ message }),
}

/** Asks the AI for a fix to a failed run (docs/auto-tests.md §6.4). */
export class StartFix extends Command.Service<StartFix>()("monitors/StartFix", {
  args: { monitorId: Schema.String, checkId: Schema.String },
  success: MonitorPageMessage,
}) {
  static readonly layer = this.toLayer(startFixCommand(fixReplies))
}

export class PollFix extends Command.Service<PollFix>()("monitors/PollFix", {
  args: { jobId: Schema.String, after: Schema.Number, delayMs: Schema.Number },
  success: MonitorPageMessage,
}) {
  static readonly layer = this.toLayer(pollCommand(fixReplies))
}

export class StopFix extends Command.Service<StopFix>()("monitors/StopFix", {
  args: { jobId: Schema.String },
  success: MonitorPageMessage,
}) {
  static readonly layer = this.toLayer(stopCommand(fixReplies))
}

const apiError = (cause: unknown, fallback: string): ApiError => cause instanceof ApiError ? cause : new ApiError({ status: 0, message: fallback })

/** Runs a check now and waits for its result; history and status refresh. */
export class RunCheck extends Command.Service<RunCheck>()("monitors/RunCheck", {
  args: { id: Schema.String, teamId: Schema.String },
  success: MonitorPageMessage,
}) {
  static readonly layer = this.toLayer(({ id, teamId }) =>
    Effect.tryPromise({ try: () => runCheckNow(id), catch: (cause) => apiError(cause, "The check couldn't run") }).pipe(
      Effect.tap(() => Effect.all([CheckHistory.invalidate({ monitorId: id }), MonitorDetailQuery.invalidate({ id }), Monitors.invalidate({ teamId }), TeamChecks.invalidate()])),
      Effect.match({
        onSuccess: (check) => MonitorPageMessage.SucceededRunCheck({ checkId: check.id }),
        onFailure: (error) => MonitorPageMessage.FailedRunCheck({ message: error.message }),
      }),
    )
  )
}

/** Saves a change to the monitor (script, settings, name, URL, schedule, pause). */
export class SaveMonitor extends Command.Service<SaveMonitor>()("monitors/SaveMonitor", {
  args: {
    id: Schema.String,
    teamId: Schema.String,
    name: Schema.optionalKey(Schema.String),
    url: Schema.optionalKey(Schema.String),
    script: Schema.optionalKey(Schema.String),
    intervalMinutes: Schema.optionalKey(Schema.Number),
    /** The whole settings object: the server replaces it, so unchanged fields must be sent too. */
    autoTestSettings: Schema.optionalKey(AutoTestSettingsSchema),
    paused: Schema.optionalKey(Schema.Boolean),
  },
  success: MonitorPageMessage,
}) {
  static readonly layer = this.toLayer(({ id, teamId, ...rest }) => {
    const patch: MonitorPatch = rest
    return Effect.tryPromise({ try: () => updateMonitor(id, patch), catch: (cause) => apiError(cause, "Couldn't save the monitor") }).pipe(
      Effect.tap(() => Effect.all([MonitorDetailQuery.invalidate({ id }), Monitors.invalidate({ teamId })])),
      Effect.match({
        onSuccess: () => MonitorPageMessage.SucceededSaveMonitor(),
        onFailure: (error) => MonitorPageMessage.FailedSaveMonitor({ message: error.message, issues: error.issues ?? [] }),
      }),
    )
  })
}

/** Deletes the monitor. */
export class DeleteMonitor extends Command.Service<DeleteMonitor>()("monitors/DeleteMonitor", {
  args: { id: Schema.String, teamId: Schema.String },
  success: MonitorPageMessage,
}) {
  static readonly layer = this.toLayer(({ id, teamId }) =>
    Effect.tryPromise({ try: () => deleteMonitor(id), catch: (cause) => apiError(cause, "Couldn't delete the monitor") }).pipe(
      Effect.tap(() => Effect.all([Monitors.invalidate({ teamId }), TeamChecks.invalidate()])),
      Effect.match({
        onSuccess: () => MonitorPageMessage.SucceededDeleteMonitor(),
        onFailure: (error) => MonitorPageMessage.FailedDeleteMonitor({ message: error.message }),
      }),
    )
  )
}

const styles = stylex.create({
  page: { display: "flex", flexDirection: "column", gap: 16 },
  back: { fontSize: "0.875rem", color: tokens.fgMuted, textDecoration: "none" },
  header: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 },
  titleRow: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  name: { margin: 0, fontSize: "1.375rem", fontWeight: 700, letterSpacing: "-0.01em", color: tokens.fg },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 },
  panel: { display: "flex", flexDirection: "column", gap: 16 },
  grid: { display: "grid", gridTemplateColumns: { default: "repeat(4, minmax(0, 1fr))", "@media (max-width: 900px)": "repeat(2, minmax(0, 1fr))" }, gap: 12 },
  stat: { display: "flex", flexDirection: "column", gap: 4, padding: 14, borderRadius: tokens.radius, borderWidth: 1, borderStyle: "solid", borderColor: tokens.border },
  statLabel: { fontSize: "0.75rem", color: tokens.fgMuted },
  statValue: { fontSize: "0.9375rem", fontWeight: 600, color: tokens.fg, overflowWrap: "anywhere" },
  statMono: { fontFamily: tokens.fontMono, fontSize: "0.8125rem", fontWeight: 500 },
  lastCheck: { display: "flex", flexDirection: "column", gap: 8 },
  lastLine: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: "0.875rem", color: tokens.fg },
  lastError: { margin: 0, fontSize: "0.875rem", color: tokens.dangerText, fontWeight: 500 },
  link: { fontSize: "0.875rem", color: tokens.accentText, textDecoration: "none", fontWeight: 500 },
  muted: { margin: 0, fontSize: "0.875rem", color: tokens.fgMuted },
  form: { display: "flex", flexDirection: "column", gap: 16, maxWidth: 760 },
  script: { margin: 0, padding: 12, borderRadius: tokens.radiusSm, backgroundColor: tokens.bgSubtle, fontFamily: tokens.fontMono, fontSize: "0.8125rem", lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: tokens.fg },
  history: { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column" },
  historyRow: {
    display: "grid",
    gridTemplateColumns: "20px 170px 70px 1fr",
    alignItems: "baseline",
    gap: 10,
    paddingTop: 8,
    paddingBottom: 8,
    paddingLeft: 8,
    paddingRight: 8,
    borderRadius: tokens.radiusSm,
    backgroundColor: { default: "transparent", ":hover": tokens.bgSubtle },
    color: tokens.fg,
    fontSize: "0.8125rem",
    textDecoration: "none",
  },
  historyRowStatic: { cursor: "default" },
  historyRowSelected: { backgroundColor: tokens.bgSubtle, fontWeight: 600 },
  up: { color: tokens.successText, fontWeight: 700 },
  down: { color: tokens.dangerText, fontWeight: 700 },
  when: { color: tokens.fgMuted, fontVariantNumeric: "tabular-nums" },
  detail: { color: tokens.fgMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  running: { margin: 0, fontSize: "0.875rem", color: tokens.fg },
  danger: { borderColor: tokens.statusDown },
  confirm: { fontSize: "0.8125rem", color: tokens.dangerText },
})

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`
const every = (minutes: number): string => (minutes === 60 ? "hour" : `${minutes} minutes`)

const describeCheck = (kind: MonitorDetail["kind"], check: CheckRow): string => {
  if (check.success) return kind === "auto_test" ? "Passed" : `HTTP ${check.statusCode ?? ""}`.trim()
  return check.errorMessage ?? (check.errorTag ?? "Failed")
}

/** The tabs a kind of monitor has, in order. */
export const tabsFor = (kind: MonitorDetail["kind"]): ReadonlyArray<MonitorTab> =>
  kind === "auto_test" ? ["overview", "runs", "script", "settings"] : ["overview", "runs", "settings"]

const TAB_LABELS = (kind: MonitorDetail["kind"]): Record<MonitorTab, string> => ({
  overview: "Overview",
  runs: kind === "auto_test" ? "Runs" : "Checks",
  script: "Script",
  settings: "Settings",
})

export const MonitorPageNoDeps = Html.component({
  name: "MonitorPage",
  props: Schema.Struct({
    id: Schema.String,
    teamId: Schema.String,
    tab: MonitorTab,
    /** The run shown on the Runs tab; absent means the latest. */
    checkId: Schema.optionalKey(Schema.String),
  }),
  model: Schema.Struct({
    /** Unsaved edits; null means "the saved value". They survive switching tabs. */
    draftScript: Schema.NullOr(Schema.String),
    draftName: Schema.NullOr(Schema.String),
    draftUrl: Schema.NullOr(Schema.String),
    draftBrowser: Schema.NullOr(BrowserNameSchema),
    draftDevice: Schema.NullOr(DeviceSchema),
    draftInterval: Schema.NullOr(Schema.Number),
    error: Schema.NullOr(Schema.String),
    saved: Schema.NullOr(Schema.String),
    serverIssues: Schema.Array(ApiIssue),
    confirmingDelete: Schema.Boolean,
    /** Suggest a fix: the AI's job for this page, and whether its fix was applied. */
    fixJob: Schema.NullOr(DescribeJob),
    fixError: Schema.NullOr(Schema.String),
    fixNeedsSetup: Schema.Boolean,
    applyingFix: Schema.Boolean,
    fixApplied: Schema.Boolean,
  }),
  message: MonitorPageMessage,
  queries: {
    monitor: { query: MonitorDetailQuery, args: ({ props }) => ({ id: props.id }) },
    history: { query: CheckHistory, args: ({ props }) => ({ monitorId: props.id }) },
    options: { query: AutoTestOptionsQuery, args: () => ({}) },
    run: {
      query: AutoTestRunQuery,
      args: ({ props, queries }) => {
        const monitor = queries.monitor
        if (!AsyncResult.isSuccess(monitor) || monitor.value.kind !== "auto_test" || props.tab !== "runs") return undefined
        const history = queries.history
        const checkId = props.checkId ?? (AsyncResult.isSuccess(history) ? history.value[0]?.id : undefined)
        return checkId === undefined ? undefined : { checkId }
      },
    },
  },
}).make({
  init: () => ({
    draftScript: null,
    draftName: null,
    draftUrl: null,
    draftBrowser: null,
    draftDevice: null,
    draftInterval: null,
    error: null,
    saved: null,
    serverIssues: [],
    confirmingDelete: false,
    fixJob: null,
    fixError: null,
    fixNeedsSetup: false,
    applyingFix: false,
    fixApplied: false,
  }),
  update: {
    ClickedSuggestFix: ($, { checkId }) =>
      $.evolve({ fixJob: null, fixError: null, fixNeedsSetup: false, fixApplied: false }).run(StartFix.make({ monitorId: $.props.id, checkId })),
    SucceededStartJob: ($, { job }) =>
      $.evolve({ fixJob: mergeJob(null, job) }).run(PollFix.make({ jobId: job.id, after: 0, delayMs: POLL_EVERY_MS })),
    FailedStartJob: ($, { message, needsSetup }) => $.evolve({ fixError: message, fixNeedsSetup: needsSetup }),
    PolledJob: ($, { job }) => {
      if ($.model.fixJob === null || $.model.fixJob.id !== job.id) return $.model
      const merged = mergeJob($.model.fixJob, job)
      const next = $.evolve({ fixJob: merged, fixError: null })
      return merged.status === "running" ? next.run(PollFix.make({ jobId: job.id, after: lastSeq(merged), delayMs: POLL_EVERY_MS })) : next
    },
    FailedPollJob: ($, { message }) => $.evolve({ fixError: message }),
    ClickedStopFix: ($) => $.model.fixJob === null ? $.model : $.run(StopFix.make({ jobId: $.model.fixJob.id })),
    ClickedApplyFix: ($) => {
      const script = $.model.fixJob?.repair?.script
      if (script === undefined) return $.model
      return $.evolve({ applyingFix: true, error: null, saved: null }).run(SaveMonitor.make({ id: $.props.id, teamId: $.props.teamId, script }))
    },
    ClickedDismissFix: ($) => $.evolve({ fixJob: null, fixError: null, fixNeedsSetup: false, fixApplied: false }),
    ClickedRunNow: ($) => $.evolve({ error: null, saved: null }).run(RunCheck.make({ id: $.props.id, teamId: $.props.teamId })),
    SucceededRunCheck: ($, { checkId }) =>
      $.run(AppNavigation.Monitor.push({ params: { id: $.props.id }, search: { tab: "runs", check: checkId } }).pipe(Command.asNoop)),
    FailedRunCheck: ($, { message }) => $.evolve({ error: message }),

    ClickedEditScript: ($) => {
      const monitor = $.queries.monitor
      return AsyncResult.isSuccess(monitor) ? $.evolve({ draftScript: monitor.value.script ?? "", error: null, saved: null, serverIssues: [] }) : $.model
    },
    ClickedCancelScript: ($) => $.evolve({ draftScript: null, error: null, serverIssues: [] }),
    UpdatedDraftScript: ($, { value }) => $.evolve({ draftScript: value, serverIssues: [] }),
    ClickedSaveScript: ($) => {
      const script = $.model.draftScript
      if (script === null) return $.model
      if (scriptIssues(script).some((issue) => issue.severity === "error")) return $.evolve({ error: "Fix the script problems listed under the editor first." })
      return $.evolve({ error: null }).run(SaveMonitor.make({ id: $.props.id, teamId: $.props.teamId, script }))
    },

    UpdatedDraftName: ($, { value }) => $.evolve({ draftName: value, saved: null }),
    UpdatedDraftUrl: ($, { value }) => $.evolve({ draftUrl: value, saved: null }),
    SelectedDraftBrowser: ($, { value }) => $.evolve({ draftBrowser: value, saved: null }),
    SelectedDraftDevice: ($, { value }) => $.evolve({ draftDevice: value, saved: null }),
    SelectedDraftInterval: ($, { value }) => $.evolve({ draftInterval: value, saved: null }),
    ClickedResetSettings: ($) => $.evolve({ draftName: null, draftUrl: null, draftBrowser: null, draftDevice: null, draftInterval: null, error: null }),
    ClickedSaveSettings: ($) => {
      const monitor = $.queries.monitor
      if (!AsyncResult.isSuccess(monitor)) return $.model
      const m = monitor.value
      const name = ($.model.draftName ?? m.name).trim()
      if (name === "" || name.length > 80) return $.evolve({ error: "Give the monitor a name (up to 80 characters)." })
      const autoTest = m.kind === "auto_test"
      return $.evolve({ error: null }).run(SaveMonitor.make({
        id: $.props.id,
        teamId: $.props.teamId,
        name,
        intervalMinutes: $.model.draftInterval ?? m.intervalMinutes,
        ...(autoTest
          ? {
            autoTestSettings: {
              ...m.autoTestSettings,
              browser: $.model.draftBrowser ?? m.autoTestSettings?.browser ?? "chromium",
              device: $.model.draftDevice ?? m.autoTestSettings?.device ?? "desktop",
            },
          }
          : { url: ($.model.draftUrl ?? m.url).trim() }),
      }))
    },
    SucceededSaveMonitor: ($) =>
      $.evolve({
        draftScript: null,
        draftName: null,
        draftUrl: null,
        draftBrowser: null,
        draftDevice: null,
        draftInterval: null,
        error: null,
        serverIssues: [],
        saved: $.model.applyingFix ? "Fix applied." : "Saved.",
        applyingFix: false,
        fixApplied: $.model.applyingFix || $.model.fixApplied,
      }),
    FailedSaveMonitor: ($, { message, issues }) => $.evolve({ error: message, serverIssues: issues, applyingFix: false }),

    ClickedPauseToggle: ($) => {
      const monitor = $.queries.monitor
      if (!AsyncResult.isSuccess(monitor)) return $.model
      return $.run(SaveMonitor.make({ id: $.props.id, teamId: $.props.teamId, paused: !monitor.value.paused }))
    },
    ClickedDelete: ($) => $.evolve({ confirmingDelete: true }),
    ClickedCancelDelete: ($) => $.evolve({ confirmingDelete: false }),
    ClickedConfirmDelete: ($) => $.run(DeleteMonitor.make({ id: $.props.id, teamId: $.props.teamId })),
    SucceededDeleteMonitor: ($) => $.run(AppNavigation.Monitors.push({ search: { status: "all", page: 1, kind: "all" } }).pipe(Command.asNoop)),
    FailedDeleteMonitor: ($, { message }) => $.evolve({ error: message, confirmingDelete: false }),
  },
  view: (h, model) => {
    const back = sx(h.a.attr("href", AppRoute.Monitors.href()), styles.back).children("← All monitors")
    const monitorResult = h.queries.monitor
    if (!AsyncResult.isSuccess(monitorResult)) {
      return sx(h.div, styles.page).children(
        back,
        sx(h.p.attr("role", monitorResult._tag === "Failure" ? "alert" : "status"), styles.muted).children(
          monitorResult._tag === "Failure" ? "This monitor doesn't exist, or you can't see it." : "Loading monitor…",
        ),
      )
    }
    const monitor = monitorResult.value
    const kind = monitor.kind
    const autoTest = kind === "auto_test"
    const tabs = tabsFor(kind)
    const tab = tabs.includes(h.props.tab) ? h.props.tab : "overview"
    const history = AsyncResult.isSuccess(h.queries.history) ? h.queries.history.value : []
    const historyLoaded = AsyncResult.isSuccess(h.queries.history)
    const running = h.isRunning(RunCheck)
    const saving = h.isRunning(SaveMonitor)
    const options = AsyncResult.isSuccess(h.queries.options) ? h.queries.options.value : undefined
    const status = monitor.paused ? "paused" : monitor.lastStatus ?? "pending"
    const labels = TAB_LABELS(kind)
    const tabHref = (id: MonitorTab, check?: string) =>
      AppRoute.Monitor.href({ params: { id: monitor.id }, search: { tab: id, ...(check === undefined ? {} : { check }) } })
    const runHref = (check: string) => tabHref("runs", check)

    const header = sx(h.div, styles.header).children(
      sx(h.div, styles.titleRow).children(
        sx(h.h2, styles.name).children(monitor.name),
        Badge(h, "outline").children(autoTest ? "Auto test" : "HTTP"),
        StatusBadge(h, status),
      ),
      sx(h.div, styles.actions).children(
        Button(h, { disabled: running }).on("click", MonitorPageMessage.ClickedRunNow()).children(running ? "Running…" : "Run now"),
      ),
    )

    const tabBar = PageTabs(h, {
      label: "Monitor sections",
      active: tab,
      tabs: tabs.map((id) => ({
        id,
        label: labels[id],
        href: tabHref(id),
        ...(id === "runs" && history.length > 0 ? { badge: String(history.length) } : {}),
        ...(id === "script" && model.draftScript !== null ? { badge: "edited" } : {}),
      })),
    })

    const messages = [
      running && autoTest
        ? sx(h.p.attr("role", "status"), styles.running).children("Running the auto test in a real browser… this can take up to a couple of minutes.")
        : null,
      model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
    ]

    // --- Overview -----------------------------------------------------------------
    const stat = (label: string, value: string, mono = false) =>
      sx(h.div.key(label), styles.stat).children(sx(h.span, styles.statLabel).children(label), sx(h.span, styles.statValue, mono && styles.statMono).children(value))
    const passed = history.filter((c) => c.success).length
    const latest = history[0]
    const historyRows = (rows: ReadonlyArray<CheckRow>, selectable: boolean, selected: string | undefined) =>
      sx(h.ul.attr("aria-label", "Recent checks"), styles.history).children(
        ...rows.map((check) => {
          const cells = [
            sx(h.span, check.success ? styles.up : styles.down).children(check.success ? "✓" : "✗"),
            sx(h.span, styles.when).children(new Date(check.checkedAt).toLocaleString()),
            sx(h.span, styles.when).children(seconds(check.latencyMs)),
            sx(h.span, styles.detail).children(describeCheck(kind, check)),
          ]
          return h.li.key(check.id).children(
            selectable
              ? sx(h.a.attr("href", runHref(check.id)).attr("aria-current", check.id === selected ? "true" : undefined), styles.historyRow, check.id === selected && styles.historyRowSelected).children(...cells)
              : sx(h.div, styles.historyRow, styles.historyRowStatic).children(...cells),
          )
        }),
      )

    const overview = sx(h.div, styles.panel).children(
      autoTest && monitor.script !== undefined
        ? TriageCard(h, { props: { monitorId: monitor.id, script: monitor.script, failing: monitor.lastStatus === "down" } })
        : null,
      sx(h.div, styles.grid).children(
        stat(autoTest ? "Starts at" : "URL", monitor.url, true),
        stat("Runs every", every(monitor.intervalMinutes)),
        autoTest && monitor.autoTestSettings !== undefined
          ? stat("Browser", `${monitor.autoTestSettings.browser} · ${monitor.autoTestSettings.device}`)
          : stat("Timeout", seconds(monitor.timeoutMs)),
        stat("Recent results", history.length === 0 ? "—" : `${passed}/${history.length} passed`),
      ),
      Card(h).children(
        CardHeader(h).children(CardTitle(h).children("Last check")),
        CardContent(h, styles.lastCheck).children(
          latest === undefined
            ? sx(h.p, styles.muted).children(historyLoaded ? "No checks yet. Use Run now to try it." : "Loading…")
            : h.div.children(
              sx(h.div, styles.lastLine).children(
                Badge(h, latest.success ? "up" : "down").children(latest.success ? "Passed" : "Failed"),
                h.span.children(new Date(latest.checkedAt).toLocaleString()),
                sx(h.span, styles.when).children(`in ${seconds(latest.latencyMs)}`),
              ),
              latest.success ? null : sx(h.p, styles.lastError).children(describeCheck(kind, latest)),
              autoTest ? sx(h.a.attr("href", runHref(latest.id)), styles.link).children("See this run step by step →") : null,
            ),
        ),
      ),
      history.length <= 1 ? null : Card(h).children(
        CardHeader(h).children(CardTitle(h).children("Recent checks")),
        CardContent(h).children(
          historyRows(history.slice(0, 5), autoTest, undefined),
          sx(h.a.attr("href", tabHref("runs")), styles.link).children(`All ${labels.runs.toLowerCase()} →`),
        ),
      ),
    )

    // --- Runs / Checks ---------------------------------------------------------------
    const shownCheckId = h.props.checkId ?? latest?.id
    const runResult = h.queries.run
    const runs = sx(h.div, styles.panel).children(
      autoTest
        ? Card(h).children(
          CardHeader(h).children(CardTitle(h).children(h.props.checkId === undefined || h.props.checkId === latest?.id ? "Latest run" : "Selected run")),
          CardContent(h).children(
            shownCheckId === undefined
              ? sx(h.p, styles.muted).children(historyLoaded ? "No runs yet. Use Run now to try it." : "Loading…")
              : AsyncResult.isSuccess(runResult)
              ? h.div.children(
                AutoTestRunView(h, runResult.value),
                runResult.value.result.status === "failed"
                  ? FixPanel(h, {
                    job: model.fixJob,
                    error: model.fixError,
                    needsSetup: model.fixNeedsSetup,
                    available: !AsyncResult.isSuccess(h.queries.options) || h.queries.options.value.ai !== false,
                    starting: h.isRunning(StartFix),
                    applying: model.applyingFix,
                    applied: model.fixApplied,
                  }, {
                    onStart: () => MonitorPageMessage.ClickedSuggestFix({ checkId: runResult.value.checkId }),
                    onStop: () => MonitorPageMessage.ClickedStopFix(),
                    onApply: () => MonitorPageMessage.ClickedApplyFix(),
                    onDismiss: () => MonitorPageMessage.ClickedDismissFix(),
                  })
                  : null,
              )
              : sx(h.p, styles.muted).children(runResult._tag === "Failure" ? "This run's details aren't available." : "Loading the run…"),
          ),
        )
        : null,
      Card(h).children(
        CardHeader(h).children(
          CardTitle(h).children(autoTest ? "All runs" : "All checks"),
          autoTest ? CardDescription(h).children("Choose a run to see it step by step.") : null,
        ),
        CardContent(h).children(
          history.length === 0
            ? sx(h.p, styles.muted).children(historyLoaded ? "No checks yet." : "Loading checks…")
            : historyRows(history, autoTest, shownCheckId),
        ),
      ),
    )

    // --- Script ----------------------------------------------------------------------
    const scriptCard = Card(h).children(
      CardHeader(h).children(
        CardTitle(h).children("Script"),
        CardDescription(h).children("One action per line; # starts a step. Saving starts a fresh schedule."),
      ),
      CardContent(h).children(
        model.draftScript === null
          ? sx(h.div, styles.panel).children(
            sx(h.pre.attr("aria-label", "Auto test script"), styles.script).children(monitor.script ?? ""),
            sx(h.div, styles.actions).children(Button(h, { variant: "outline" }).on("click", MonitorPageMessage.ClickedEditScript()).children("Edit script")),
          )
          : sx(h.form.attr("novalidate", "true").on("submit", () => MonitorPageMessage.ClickedSaveScript()), styles.form).children(
            ScriptEditor(h, { name: "script", value: model.draftScript, onInput: (value) => MonitorPageMessage.UpdatedDraftScript({ value }), serverIssues: model.serverIssues }),
            sx(h.div, styles.actions).children(
              Button(h, { type: "submit", disabled: saving }).children(saving ? "Saving…" : "Save script"),
              Button(h, { variant: "ghost" }).on("click", MonitorPageMessage.ClickedCancelScript()).children("Discard changes"),
            ),
          ),
      ),
    )

    const script = sx(h.div, styles.panel).children(scriptCard, ScriptHistory(h, { props: { monitorId: monitor.id } }))

    // --- Settings -------------------------------------------------------------------
    const settings = sx(h.div, styles.panel).children(
      Card(h).children(
        CardHeader(h).children(CardTitle(h).children("General")),
        CardContent(h).children(
          sx(h.form.attr("novalidate", "true").attr("aria-label", "Monitor settings").on("submit", () => MonitorPageMessage.ClickedSaveSettings()), styles.form).children(
            sx(h.label, fieldStyles.label).children(
              "Name",
              sx(h.input.attr("name", "name").attr("maxlength", "80").value(model.draftName ?? monitor.name)
                .on("input", (payload) => MonitorPageMessage.UpdatedDraftName({ value: payload.value })), fieldStyles.input),
            ),
            autoTest
              ? AutoTestSettingsFields(h, {
                browsers: options?.browsers ?? [model.draftBrowser ?? monitor.autoTestSettings?.browser ?? "chromium"],
                browser: model.draftBrowser ?? monitor.autoTestSettings?.browser ?? "chromium",
                device: model.draftDevice ?? monitor.autoTestSettings?.device ?? "desktop",
                intervalMinutes: model.draftInterval ?? monitor.intervalMinutes,
                intervals: AUTO_TEST_INTERVALS,
                onBrowser: (value) => MonitorPageMessage.SelectedDraftBrowser({ value }),
                onDevice: (value) => MonitorPageMessage.SelectedDraftDevice({ value }),
                onInterval: (value) => MonitorPageMessage.SelectedDraftInterval({ value }),
              })
              : h.div.children(
                sx(h.label, fieldStyles.label).children(
                  "URL",
                  sx(h.input.attr("name", "url").attr("type", "url").value(model.draftUrl ?? monitor.url)
                    .on("input", (payload) => MonitorPageMessage.UpdatedDraftUrl({ value: payload.value })), fieldStyles.input, fieldStyles.inputMono),
                ),
                sx(h.label, fieldStyles.label).children(
                  "Check every",
                  sx(h.select.attr("name", "intervalMinutes").value(String(model.draftInterval ?? monitor.intervalMinutes))
                    .on("change", (payload) => MonitorPageMessage.SelectedDraftInterval({ value: Number(payload.value) })), fieldStyles.select).children(
                      ...HTTP_INTERVALS.map((m) => h.option.key(String(m)).attr("value", String(m)).children(m === 60 ? "hour" : `${m} min`)),
                    ),
                ),
              ),
            sx(h.div, styles.actions).children(
              Button(h, { type: "submit", disabled: saving }).children(saving ? "Saving…" : "Save settings"),
              Button(h, { variant: "ghost" }).on("click", MonitorPageMessage.ClickedResetSettings()).children("Reset"),
              model.saved === null ? null : sx(h.span.attr("role", "status"), styles.when).children(model.saved),
            ),
          ),
        ),
      ),
      AlertSettings(h, {
        props: {
          monitorId: monitor.id,
          teamId: monitor.teamId,
          autoTestSettings: autoTest ? { browser: "chromium" as const, device: "desktop" as const, ...monitor.autoTestSettings } : null,
        },
      }),
      Card(h).children(
        CardHeader(h).children(
          CardTitle(h).children(monitor.paused ? "Paused" : "Running on schedule"),
          CardDescription(h).children(monitor.paused ? "No scheduled checks run while paused. Run now still works." : `Checked every ${every(monitor.intervalMinutes)}.`),
        ),
        CardContent(h).children(
          Button(h, { variant: "outline", disabled: saving }).on("click", MonitorPageMessage.ClickedPauseToggle()).children(monitor.paused ? "Resume" : "Pause"),
        ),
      ),
      Card(h, styles.danger).children(
        CardHeader(h).children(
          CardTitle(h).children("Delete monitor"),
          CardDescription(h).children("Removes the monitor and its check history. This can't be undone."),
        ),
        CardContent(h).children(
          model.confirmingDelete
            ? sx(h.div, styles.actions).children(
              sx(h.span, styles.confirm).children("Delete this monitor and its history?"),
              Button(h, { variant: "outline", size: "sm" }).on("click", MonitorPageMessage.ClickedConfirmDelete()).children("Delete"),
              Button(h, { variant: "ghost", size: "sm" }).on("click", MonitorPageMessage.ClickedCancelDelete()).children("Keep"),
            )
            : Button(h, { variant: "outline" }).on("click", MonitorPageMessage.ClickedDelete()).children("Delete monitor"),
        ),
      ),
    )

    return sx(h.div, styles.page).children(
      back,
      header,
      tabBar,
      ...messages,
      sx(h.section.attr("aria-label", labels[tab]).attr("data-panel", tab), styles.panel).children(
        tab === "runs" ? runs : tab === "script" ? script : tab === "settings" ? settings : overview,
      ),
    )
  },
})

export const MonitorPage = Component.provide(MonitorPageNoDeps, [
  StartFix.layer,
  PollFix.layer,
  StopFix.layer,
  RunCheck.layer,
  SaveMonitor.layer,
  DeleteMonitor.layer,
  MonitorDetailQuery.layer,
  CheckHistory.layer,
  AutoTestOptionsQuery.layer,
  AutoTestRunQuery.layer,
])
