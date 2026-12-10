import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { ApiError, ApiIssue } from "../api/client.ts"
import { BrowserNameSchema, createJourneyMonitor, DeviceSchema } from "../api/journeys.ts"
import { JourneyOptionsQuery } from "../api/journeyQueries.ts"
import { Monitors, TeamChecks } from "../api/queries.ts"
import { AppNavigation, AppRoute, NewJourneyTab } from "../routes.ts"
import { PageTabs } from "../components/ui/tabs.ts"
import { Button } from "../components/ui/button.ts"
import { Card, CardContent } from "../components/ui/card.ts"
import { fieldStyles } from "../components/fieldStyles.ts"
import { ScriptEditor, scriptIssues } from "../components/journey/ScriptEditor.ts"
import { JourneySettingsFields } from "../components/journey/JourneySettingsFields.ts"

// /auto-tests/new: name the auto test, write (or paste) its script on the
// Script tab, pick how it runs on the Settings tab, save. The script is checked
// as you type; the server checks it again on save. ("Auto test" is the product
// name for a journey monitor; the API calls it kind "journey".)

export const STARTER_SCRIPT = `# Open the home page
Go to https://shop.example.com
Expect the title to contain "Shop"

# Search for something
Type "running shoes" into "Search"
Press Enter
Expect to see "results"
`

export const JOURNEY_INTERVALS: ReadonlyArray<number> = [5, 15, 30, 60]

export const NewJourneyMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  UpdatedScript: { value: Schema.String },
  SelectedBrowser: { value: BrowserNameSchema },
  SelectedDevice: { value: DeviceSchema },
  SelectedInterval: { value: Schema.Number },
  SubmittedJourney: {},
  SucceededCreateJourney: { id: Schema.String },
  FailedCreateJourney: { message: Schema.String, issues: Schema.Array(ApiIssue) },
})
export type NewJourneyMessage = typeof NewJourneyMessage.Type

/** Creates the journey monitor; the team's monitor list refreshes. */
export class CreateJourney extends Command.Service<CreateJourney>()("journeys/CreateJourney", {
  args: {
    teamId: Schema.String,
    name: Schema.String,
    script: Schema.String,
    intervalMinutes: Schema.Number,
    browser: BrowserNameSchema,
    device: DeviceSchema,
  },
  success: NewJourneyMessage,
}) {
  static readonly layer = this.toLayer(({ teamId, name, script, intervalMinutes, browser, device }) =>
    Effect.tryPromise({
      try: () => createJourneyMonitor(teamId, { name, script, intervalMinutes, journeySettings: { browser, device } }),
      catch: (cause) => cause instanceof ApiError ? cause : new ApiError({ status: 0, message: "Failed to create the auto test" }),
    }).pipe(
      Effect.tap(() => Effect.all([Monitors.invalidate({ teamId }), TeamChecks.invalidate()])),
      Effect.match({
        onSuccess: (monitor) => NewJourneyMessage.SucceededCreateJourney({ id: monitor.id }),
        onFailure: (error) => NewJourneyMessage.FailedCreateJourney({ message: error.message, issues: error.issues ?? [] }),
      }),
    )
  )
}

const styles = stylex.create({
  form: { display: "flex", flexDirection: "column", gap: 18, paddingTop: 20 },
  row: { display: "flex", flexWrap: "wrap", gap: 16 },
  intro: { margin: 0, fontSize: 14, color: tokens.fgMuted, maxWidth: 720 },
  actions: { display: "flex", alignItems: "center", gap: 12 },
  cancel: { fontSize: 14, color: tokens.fgMuted },
  narrowField: { minWidth: 160 },
})

export const NewJourneyPageNoDeps = Html.component({
  name: "NewJourneyPage",
  props: Schema.Struct({ teamId: Schema.String, tab: NewJourneyTab }),
  model: Schema.Struct({
    name: Schema.String,
    script: Schema.String,
    browser: BrowserNameSchema,
    device: DeviceSchema,
    intervalMinutes: Schema.Number,
    error: Schema.NullOr(Schema.String),
    serverIssues: Schema.Array(ApiIssue),
  }),
  message: NewJourneyMessage,
  queries: { options: { query: JourneyOptionsQuery, args: () => ({}) } },
}).make({
  init: () => ({
    name: "",
    script: STARTER_SCRIPT,
    browser: "chromium" as const,
    device: "desktop" as const,
    intervalMinutes: 15,
    error: null,
    serverIssues: [],
  }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    UpdatedScript: ($, { value }) => $.evolve({ script: value, serverIssues: [] }),
    SelectedBrowser: ($, { value }) => $.evolve({ browser: value }),
    SelectedDevice: ($, { value }) => $.evolve({ device: value }),
    SelectedInterval: ($, { value }) => $.evolve({ intervalMinutes: value }),
    SubmittedJourney: ($) => {
      const name = $.model.name.trim()
      if (name === "" || name.length > 80) return $.evolve({ error: "Give the auto test a name (up to 80 characters)." })
      if (scriptIssues($.model.script).some((issue) => issue.severity === "error")) {
        return $.evolve({ error: "Fix the problems on the Script tab first." })
      }
      return $.evolve({ error: null }).run(CreateJourney.make({
        teamId: $.props.teamId,
        name,
        script: $.model.script,
        intervalMinutes: $.model.intervalMinutes,
        browser: $.model.browser,
        device: $.model.device,
      }))
    },
    SucceededCreateJourney: ($, { id }) => $.run(AppNavigation.Monitor.push({ params: { id } }).pipe(Command.asNoop)),
    FailedCreateJourney: ($, { message, issues }) => $.evolve({ error: message, serverIssues: issues }),
  },
  view: (h, model) => {
    const options = h.queries.options
    const offered = AsyncResult.isSuccess(options) ? options.value : undefined
    const saving = h.isRunning(CreateJourney)
    const errors = scriptIssues(model.script).filter((issue) => issue.severity === "error").length + model.serverIssues.length
    const tab = h.props.tab
    return Card(h).children(
      CardContent(h).children(
        sx(h.form.attr("novalidate", "true").attr("aria-label", "New auto test").on("submit", () => NewJourneyMessage.SubmittedJourney()), styles.form).children(
          sx(h.p, styles.intro).children(
            "Describe what a customer does, one line per action, the way you'd write it in a bug report. ",
            "Ferrit runs it in a real browser on a schedule and tells you which line broke and why.",
          ),
          offered !== undefined && !offered.enabled
            ? sx(h.p.attr("role", "alert"), fieldStyles.error).children("This server has no browser runner, so auto tests won't run until one is set up.")
            : null,
          sx(h.label, fieldStyles.label).children(
            "Name",
            sx(h.input.attr("name", "name").attr("maxlength", "80").attr("placeholder", "Checkout").value(model.name)
              .on("input", (payload) => NewJourneyMessage.UpdatedName({ value: payload.value })), fieldStyles.input),
          ),
          h.div.children(
            PageTabs(h, {
              label: "Auto test sections",
              active: tab,
              tabs: [
                { id: "script", label: "Script", href: AppRoute.NewJourney.href({ search: { tab: "script" } }), ...(errors > 0 ? { badge: `${errors} to fix` } : {}) },
                { id: "settings", label: "Settings", href: AppRoute.NewJourney.href({ search: { tab: "settings" } }) },
              ],
            }),
            tab === "script"
              ? ScriptEditor(h, {
                name: "script",
                value: model.script,
                onInput: (value) => NewJourneyMessage.UpdatedScript({ value }),
                serverIssues: model.serverIssues,
              })
              : JourneySettingsFields(h, {
                browsers: offered?.browsers ?? ["chromium"],
                browser: model.browser,
                device: model.device,
                intervalMinutes: model.intervalMinutes,
                intervals: JOURNEY_INTERVALS,
                onBrowser: (value) => NewJourneyMessage.SelectedBrowser({ value }),
                onDevice: (value) => NewJourneyMessage.SelectedDevice({ value }),
                onInterval: (value) => NewJourneyMessage.SelectedInterval({ value }),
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

export const NewJourneyPage = Component.provide(NewJourneyPageNoDeps, [CreateJourney.layer, JourneyOptionsQuery.layer])
