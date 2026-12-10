import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { ApiError, ApiIssue } from "../api/client.ts"
import { BrowserNameSchema, deleteMonitor, DeviceSchema, runCheckNow, updateMonitor, type CheckRow, type MonitorDetail, type MonitorPatch } from "../api/journeys.ts"
import { CheckHistory, JourneyOptionsQuery, JourneyRunQuery, MonitorDetailQuery } from "../api/journeyQueries.ts"
import { Monitors, TeamChecks } from "../api/queries.ts"
import { AppNavigation, AppRoute } from "../routes.ts"
import { Button } from "../components/ui/button.ts"
import { Badge } from "../components/ui/badge.ts"
import { Card, CardContent, CardHeader, CardTitle } from "../components/ui/card.ts"
import { StatusBadge } from "../components/StatusBadge.ts"
import { fieldStyles } from "../components/fieldStyles.ts"
import { ScriptEditor, scriptIssues } from "../components/journey/ScriptEditor.ts"
import { JourneySettingsFields } from "../components/journey/JourneySettingsFields.ts"
import { JourneyRunView } from "../components/journey/JourneyRunView.ts"
import { JOURNEY_INTERVALS } from "./NewJourneyPage.ts"

// /monitors/:id — one monitor, HTTP or journey: status and actions, the latest
// (or chosen) run step by step, the run history, and editing a journey's script
// in place.

export const MonitorPageMessage = UiSchema.TaggedEnum({
  ClickedRunNow: {},
  SucceededRunCheck: { checkId: Schema.String },
  FailedRunCheck: { message: Schema.String },
  SelectedCheck: { checkId: Schema.String },
  ClickedEdit: {},
  ClickedCancelEdit: {},
  UpdatedDraftName: { value: Schema.String },
  UpdatedDraftScript: { value: Schema.String },
  SelectedDraftBrowser: { value: BrowserNameSchema },
  SelectedDraftDevice: { value: DeviceSchema },
  SelectedDraftInterval: { value: Schema.Number },
  ClickedSave: {},
  SucceededSaveMonitor: {},
  FailedSaveMonitor: { message: Schema.String, issues: Schema.Array(ApiIssue) },
  ClickedPauseToggle: {},
  ClickedDelete: {},
  ClickedCancelDelete: {},
  ClickedConfirmDelete: {},
  SucceededDeleteMonitor: {},
  FailedDeleteMonitor: { message: Schema.String },
})
export type MonitorPageMessage = typeof MonitorPageMessage.Type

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

/** Saves a change to the monitor (script, settings, name, schedule, pause). */
export class SaveMonitor extends Command.Service<SaveMonitor>()("monitors/SaveMonitor", {
  args: {
    id: Schema.String,
    teamId: Schema.String,
    name: Schema.optionalKey(Schema.String),
    script: Schema.optionalKey(Schema.String),
    intervalMinutes: Schema.optionalKey(Schema.Number),
    browser: Schema.optionalKey(BrowserNameSchema),
    device: Schema.optionalKey(DeviceSchema),
    paused: Schema.optionalKey(Schema.Boolean),
  },
  success: MonitorPageMessage,
}) {
  static readonly layer = this.toLayer(({ id, teamId, browser, device, ...rest }) => {
    const patch: MonitorPatch = {
      ...rest,
      ...(browser !== undefined && device !== undefined ? { journeySettings: { browser, device } } : {}),
    }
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
  page: { display: "flex", flexDirection: "column", gap: 20 },
  back: { fontSize: 14, color: tokens.fgMuted, textDecoration: "none" },
  header: { display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 },
  titleRow: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
  name: { margin: 0, fontSize: 20, fontWeight: 700, color: tokens.fg },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 },
  facts: { display: "flex", flexWrap: "wrap", gap: 20, margin: 0, fontSize: 13, color: tokens.fgMuted },
  fact: { display: "flex", flexDirection: "column", gap: 2 },
  factValue: { color: tokens.fg, fontFamily: tokens.fontMono, fontSize: 13, overflowWrap: "anywhere" },
  muted: { margin: 0, fontSize: 14, color: tokens.fgMuted },
  form: { display: "flex", flexDirection: "column", gap: 16 },
  script: { margin: 0, padding: 12, borderRadius: tokens.radiusSm, backgroundColor: tokens.bgSubtle, fontFamily: tokens.fontMono, fontSize: 13, lineHeight: 1.55, whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: tokens.fg },
  history: { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column" },
  historyRow: {
    display: "grid",
    gridTemplateColumns: "20px 170px 70px 1fr",
    alignItems: "baseline",
    gap: 10,
    width: "100%",
    paddingTop: 8,
    paddingBottom: 8,
    paddingLeft: 8,
    paddingRight: 8,
    borderWidth: 0,
    borderRadius: tokens.radiusSm,
    backgroundColor: { default: "transparent", ":hover": tokens.bgSubtle },
    color: tokens.fg,
    fontFamily: tokens.fontSans,
    fontSize: 13,
    textAlign: "left",
    cursor: "pointer",
  },
  historyRowSelected: { backgroundColor: tokens.bgSubtle, fontWeight: 600 },
  up: { color: tokens.statusUp, fontWeight: 700 },
  down: { color: tokens.statusDown, fontWeight: 700 },
  when: { color: tokens.fgMuted, fontVariantNumeric: "tabular-nums" },
  detail: { color: tokens.fgMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  running: { margin: 0, fontSize: 14, color: tokens.fg },
  confirm: { fontSize: 13, color: tokens.statusDown },
})

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`

const describeCheck = (kind: MonitorDetail["kind"], check: CheckRow): string => {
  if (check.success) return kind === "journey" ? "Passed" : `HTTP ${check.statusCode ?? ""}`.trim()
  return check.errorMessage ?? (check.errorTag ?? "Failed")
}

const draftModel = {
  draftName: Schema.String,
  draftScript: Schema.String,
  draftBrowser: BrowserNameSchema,
  draftDevice: DeviceSchema,
  draftInterval: Schema.Number,
}

export const MonitorPageNoDeps = Html.component({
  name: "MonitorPage",
  props: Schema.Struct({ id: Schema.String, teamId: Schema.String }),
  model: Schema.Struct({
    /** The run shown in detail; null means the latest. */
    selectedCheckId: Schema.NullOr(Schema.String),
    editing: Schema.Boolean,
    ...draftModel,
    error: Schema.NullOr(Schema.String),
    serverIssues: Schema.Array(ApiIssue),
    confirmingDelete: Schema.Boolean,
  }),
  message: MonitorPageMessage,
  queries: {
    monitor: { query: MonitorDetailQuery, args: ({ props }) => ({ id: props.id }) },
    history: { query: CheckHistory, args: ({ props }) => ({ monitorId: props.id }) },
    options: { query: JourneyOptionsQuery, args: () => ({}) },
    run: {
      query: JourneyRunQuery,
      args: ({ model, queries }) => {
        const monitor = queries.monitor
        if (!AsyncResult.isSuccess(monitor) || monitor.value.kind !== "journey") return undefined
        const history = queries.history
        const checkId = model.selectedCheckId ?? (AsyncResult.isSuccess(history) ? history.value[0]?.id : undefined)
        return checkId === undefined ? undefined : { checkId }
      },
    },
  },
}).make({
  init: () => ({
    selectedCheckId: null,
    editing: false,
    draftName: "",
    draftScript: "",
    draftBrowser: "chromium" as const,
    draftDevice: "desktop" as const,
    draftInterval: 15,
    error: null,
    serverIssues: [],
    confirmingDelete: false,
  }),
  update: {
    ClickedRunNow: ($) => $.evolve({ error: null }).run(RunCheck.make({ id: $.props.id, teamId: $.props.teamId })),
    SucceededRunCheck: ($, { checkId }) => $.evolve({ selectedCheckId: checkId }),
    FailedRunCheck: ($, { message }) => $.evolve({ error: message }),
    SelectedCheck: ($, { checkId }) => $.evolve({ selectedCheckId: checkId }),
    ClickedEdit: ($) => {
      const monitor = $.queries.monitor
      if (!AsyncResult.isSuccess(monitor)) return $.model
      const m = monitor.value
      return $.evolve({
        editing: true,
        error: null,
        serverIssues: [],
        draftName: m.name,
        draftScript: m.script ?? "",
        draftBrowser: m.journeySettings?.browser ?? "chromium",
        draftDevice: m.journeySettings?.device ?? "desktop",
        draftInterval: m.intervalMinutes,
      })
    },
    ClickedCancelEdit: ($) => $.evolve({ editing: false, error: null, serverIssues: [] }),
    UpdatedDraftName: ($, { value }) => $.evolve({ draftName: value }),
    UpdatedDraftScript: ($, { value }) => $.evolve({ draftScript: value, serverIssues: [] }),
    SelectedDraftBrowser: ($, { value }) => $.evolve({ draftBrowser: value }),
    SelectedDraftDevice: ($, { value }) => $.evolve({ draftDevice: value }),
    SelectedDraftInterval: ($, { value }) => $.evolve({ draftInterval: value }),
    ClickedSave: ($) => {
      const name = $.model.draftName.trim()
      if (name === "" || name.length > 80) return $.evolve({ error: "Give the journey a name (up to 80 characters)." })
      if (scriptIssues($.model.draftScript).some((issue) => issue.severity === "error")) {
        return $.evolve({ error: "Fix the script problems listed under the editor first." })
      }
      return $.evolve({ error: null }).run(SaveMonitor.make({
        id: $.props.id,
        teamId: $.props.teamId,
        name,
        script: $.model.draftScript,
        intervalMinutes: $.model.draftInterval,
        browser: $.model.draftBrowser,
        device: $.model.draftDevice,
      }))
    },
    SucceededSaveMonitor: ($) => $.evolve({ editing: false, error: null, serverIssues: [] }),
    FailedSaveMonitor: ($, { message, issues }) => $.evolve({ error: message, serverIssues: issues }),
    ClickedPauseToggle: ($) => {
      const monitor = $.queries.monitor
      if (!AsyncResult.isSuccess(monitor)) return $.model
      return $.run(SaveMonitor.make({ id: $.props.id, teamId: $.props.teamId, paused: !monitor.value.paused }))
    },
    ClickedDelete: ($) => $.evolve({ confirmingDelete: true }),
    ClickedCancelDelete: ($) => $.evolve({ confirmingDelete: false }),
    ClickedConfirmDelete: ($) => $.run(DeleteMonitor.make({ id: $.props.id, teamId: $.props.teamId })),
    SucceededDeleteMonitor: ($) => $.run(AppNavigation.Monitors.push({ search: { status: "all", page: 1 } }).pipe(Command.asNoop)),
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
    const journey = monitor.kind === "journey"
    const history = AsyncResult.isSuccess(h.queries.history) ? h.queries.history.value : []
    const shownCheckId = model.selectedCheckId ?? history[0]?.id
    const running = h.isRunning(RunCheck)
    const saving = h.isRunning(SaveMonitor)
    const options = AsyncResult.isSuccess(h.queries.options) ? h.queries.options.value : undefined
    const status = monitor.paused ? "paused" : monitor.lastStatus ?? "pending"

    const header = sx(h.div, styles.header).children(
      sx(h.div, styles.titleRow).children(
        sx(h.h2, styles.name).children(monitor.name),
        Badge(h, "outline").children(journey ? "Journey" : "HTTP"),
        StatusBadge(h, status),
      ),
      sx(h.div, styles.actions).children(
        Button(h, { disabled: running }).on("click", MonitorPageMessage.ClickedRunNow()).children(running ? "Running…" : "Run now"),
        Button(h, { variant: "outline", disabled: saving }).on("click", MonitorPageMessage.ClickedPauseToggle()).children(monitor.paused ? "Resume" : "Pause"),
        journey && !model.editing ? Button(h, { variant: "outline" }).on("click", MonitorPageMessage.ClickedEdit()).children("Edit") : null,
        model.confirmingDelete
          ? sx(h.span, styles.actions).children(
            sx(h.span, styles.confirm).children("Delete this monitor and its history?"),
            Button(h, { variant: "outline", size: "sm" }).on("click", MonitorPageMessage.ClickedConfirmDelete()).children("Delete"),
            Button(h, { variant: "ghost", size: "sm" }).on("click", MonitorPageMessage.ClickedCancelDelete()).children("Keep"),
          )
          : Button(h, { variant: "ghost" }).on("click", MonitorPageMessage.ClickedDelete()).children("Delete"),
      ),
    )

    const fact = (label: string, value: string) => sx(h.div.key(label), styles.fact).children(label, sx(h.span, styles.factValue).children(value))
    const facts = sx(h.div, styles.facts).children(
      fact(journey ? "Starts at" : "URL", monitor.url),
      fact("Runs every", monitor.intervalMinutes === 60 ? "hour" : `${monitor.intervalMinutes} minutes`),
      journey && monitor.journeySettings !== undefined ? fact("Browser", `${monitor.journeySettings.browser} · ${monitor.journeySettings.device}`) : null,
      fact("Last check", monitor.lastCheckAt === undefined ? "not yet" : new Date(monitor.lastCheckAt).toLocaleString()),
    )

    const editor = model.editing
      ? Card(h).children(
        CardHeader(h).children(CardTitle(h).children("Edit journey")),
        CardContent(h).children(
          sx(h.form.attr("novalidate", "true").on("submit", () => MonitorPageMessage.ClickedSave()), styles.form).children(
            sx(h.label, fieldStyles.label).children(
              "Name",
              sx(h.input.attr("name", "name").attr("maxlength", "80").value(model.draftName)
                .on("input", (payload) => MonitorPageMessage.UpdatedDraftName({ value: payload.value })), fieldStyles.input),
            ),
            sx(h.div, fieldStyles.label).children(
              "Script",
              ScriptEditor(h, { name: "script", value: model.draftScript, onInput: (value) => MonitorPageMessage.UpdatedDraftScript({ value }), serverIssues: model.serverIssues }),
            ),
            JourneySettingsFields(h, {
              browsers: options?.browsers ?? [model.draftBrowser],
              browser: model.draftBrowser,
              device: model.draftDevice,
              intervalMinutes: model.draftInterval,
              intervals: JOURNEY_INTERVALS,
              onBrowser: (value) => MonitorPageMessage.SelectedDraftBrowser({ value }),
              onDevice: (value) => MonitorPageMessage.SelectedDraftDevice({ value }),
              onInterval: (value) => MonitorPageMessage.SelectedDraftInterval({ value }),
            }),
            sx(h.div, styles.actions).children(
              Button(h, { type: "submit", disabled: saving }).children(saving ? "Saving…" : "Save changes"),
              Button(h, { variant: "ghost" }).on("click", MonitorPageMessage.ClickedCancelEdit()).children("Cancel"),
            ),
          ),
        ),
      )
      : null

    const runResult = h.queries.run
    const latestRun = journey
      ? Card(h).children(
        CardHeader(h).children(CardTitle(h).children(model.selectedCheckId === null || model.selectedCheckId === history[0]?.id ? "Latest run" : "Selected run")),
        CardContent(h).children(
          running ? sx(h.p.attr("role", "status"), styles.running).children("Running the journey in a real browser… this can take up to a couple of minutes.") : null,
          shownCheckId === undefined
            ? sx(h.p, styles.muted).children("No runs yet. Use Run now to try it.")
            : AsyncResult.isSuccess(runResult)
            ? JourneyRunView(h, runResult.value)
            : sx(h.p, styles.muted).children(runResult._tag === "Failure" ? "This run's details aren't available." : "Loading the run…"),
        ),
      )
      : null

    const script = journey && !model.editing
      ? Card(h).children(
        CardHeader(h).children(CardTitle(h).children("Script")),
        CardContent(h).children(sx(h.pre.attr("aria-label", "Journey script"), styles.script).children(monitor.script ?? "")),
      )
      : null

    const historyCard = Card(h).children(
      CardHeader(h).children(CardTitle(h).children("Recent checks")),
      CardContent(h).children(
        history.length === 0
          ? sx(h.p, styles.muted).children(AsyncResult.isSuccess(h.queries.history) ? "No checks yet." : "Loading checks…")
          : sx(h.ul.attr("aria-label", "Recent checks"), styles.history).children(
            ...history.map((check) =>
              h.li.key(check.id).children(
                sx(
                  h.button.attr("type", "button").attr("aria-current", check.id === shownCheckId && journey ? "true" : undefined)
                    .on("click", MonitorPageMessage.SelectedCheck({ checkId: check.id })),
                  styles.historyRow,
                  check.id === shownCheckId && journey && styles.historyRowSelected,
                ).children(
                  sx(h.span, check.success ? styles.up : styles.down).children(check.success ? "✓" : "✗"),
                  sx(h.span, styles.when).children(new Date(check.checkedAt).toLocaleString()),
                  sx(h.span, styles.when).children(seconds(check.latencyMs)),
                  sx(h.span, styles.detail).children(describeCheck(monitor.kind, check)),
                ),
              )
            ),
          ),
      ),
    )

    return sx(h.div, styles.page).children(
      back,
      header,
      facts,
      model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
      editor,
      latestRun,
      script,
      historyCard,
    )
  },
})

export const MonitorPage = Component.provide(MonitorPageNoDeps, [
  RunCheck.layer,
  SaveMonitor.layer,
  DeleteMonitor.layer,
  MonitorDetailQuery.layer,
  CheckHistory.layer,
  JourneyOptionsQuery.layer,
  JourneyRunQuery.layer,
])
