import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { ApiError } from "../../api/client.ts"
import { MonitorDetailQuery } from "../../api/autoTestQueries.ts"
import { AutoTestSettingsSchema, updateMonitor } from "../../api/autoTests.ts"
import { AlertRecipientsQuery, saveRecipients } from "../../api/history.ts"
import { Button } from "../ui/button.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card.ts"
import { fieldStyles } from "../fieldStyles.ts"

// Alerts for one monitor (M4): who gets an email when it fails twice in a row
// and when it recovers. For auto tests, also whether an AI fix that passes two
// test runs is applied without waiting for approval (docs/auto-tests.md §6.4a).

export const AlertSettingsMessage = UiSchema.TaggedEnum({
  UpdatedEmails: { value: Schema.String },
  SubmittedEmails: {},
  SucceededSaveEmails: {},
  FailedSaveEmails: { message: Schema.String },
  ToggledAutoApply: { value: Schema.Boolean },
  SucceededAutoApply: {},
  FailedAutoApply: { message: Schema.String },
})
export type AlertSettingsMessage = typeof AlertSettingsMessage.Type

const messageOf = (cause: unknown, fallback: string): string => cause instanceof ApiError ? cause.message : fallback

export class SaveRecipients extends Command.Service<SaveRecipients>()("alerts/SaveRecipients", {
  args: { monitorId: Schema.String, emails: Schema.Array(Schema.String) },
  success: AlertSettingsMessage,
}) {
  static readonly layer = this.toLayer(({ monitorId, emails }) =>
    Effect.tryPromise({ try: () => saveRecipients(monitorId, emails), catch: (cause) => cause }).pipe(
      Effect.tap(() => AlertRecipientsQuery.invalidate({ monitorId })),
      Effect.match({
        onSuccess: () => AlertSettingsMessage.SucceededSaveEmails(),
        onFailure: (cause) => AlertSettingsMessage.FailedSaveEmails({ message: messageOf(cause, "Couldn't save the recipients") }),
      }),
    )
  )
}

export class SaveAutoApply extends Command.Service<SaveAutoApply>()("alerts/SaveAutoApply", {
  args: { monitorId: Schema.String, settings: AutoTestSettingsSchema },
  success: AlertSettingsMessage,
}) {
  static readonly layer = this.toLayer(({ monitorId, settings }) =>
    Effect.tryPromise({ try: () => updateMonitor(monitorId, { autoTestSettings: settings }), catch: (cause) => cause }).pipe(
      Effect.tap(() => MonitorDetailQuery.invalidate({ id: monitorId })),
      Effect.match({
        onSuccess: () => AlertSettingsMessage.SucceededAutoApply(),
        onFailure: (cause) => AlertSettingsMessage.FailedAutoApply({ message: messageOf(cause, "Couldn't save the setting") }),
      }),
    )
  )
}

const styles = stylex.create({
  form: { display: "flex", flexDirection: "column", gap: 12, maxWidth: 560 },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 },
  textarea: { minHeight: 72, resize: "vertical", lineHeight: 1.5 },
  muted: { margin: 0, fontSize: "0.8125rem", color: tokens.fgMuted, textWrap: "pretty" },
  saved: { margin: 0, fontSize: "0.8125rem", color: tokens.successText },
  check: { display: "flex", alignItems: "flex-start", gap: 10, marginTop: 8, paddingTop: 16, borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: tokens.border, fontSize: "0.875rem", color: tokens.fg, cursor: "pointer" },
  box: { marginTop: 3, width: 16, height: 16, accentColor: tokens.accentSolid, flexShrink: 0 },
})

/** Email addresses from free text: commas, spaces or new lines between them. */
export const parseEmails = (text: string): ReadonlyArray<string> =>
  [...new Set(text.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter((e) => e !== ""))]

export const AlertSettingsNoDeps = Html.component({
  name: "AlertSettings",
  props: Schema.Struct({
    monitorId: Schema.String,
    /** For auto tests: their settings, to switch auto-apply on or off. */
    autoTestSettings: Schema.NullOr(AutoTestSettingsSchema),
  }),
  model: Schema.Struct({ emails: Schema.NullOr(Schema.String), error: Schema.NullOr(Schema.String), saved: Schema.Boolean }),
  message: AlertSettingsMessage,
  queries: { recipients: { query: AlertRecipientsQuery, args: ({ props }) => ({ monitorId: props.monitorId }) } },
}).make({
  init: () => ({ emails: null, error: null, saved: false }),
  update: {
    UpdatedEmails: ($, { value }) => $.evolve({ emails: value, saved: false }),
    SubmittedEmails: ($) => {
      const saved = AsyncResult.isSuccess($.queries.recipients) ? $.queries.recipients.value.join(", ") : ""
      const emails = parseEmails($.model.emails ?? saved)
      if (emails.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) return $.evolve({ error: "Enter email addresses, separated by commas." })
      return $.evolve({ error: null }).run(SaveRecipients.make({ monitorId: $.props.monitorId, emails }))
    },
    SucceededSaveEmails: ($) => $.evolve({ emails: null, error: null, saved: true }),
    FailedSaveEmails: ($, { message }) => $.evolve({ error: message }),
    ToggledAutoApply: ($, { value }) =>
      $.props.autoTestSettings === null ? $.model : $.evolve({ error: null }).run(SaveAutoApply.make({ monitorId: $.props.monitorId, settings: { ...$.props.autoTestSettings, autoApplyFixes: value } })),
    SucceededAutoApply: ($) => $.evolve({ error: null }),
    FailedAutoApply: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const query = h.queries.recipients
    const saved = AsyncResult.isSuccess(query) ? query.value.join(", ") : ""
    const saving = h.isRunning(SaveRecipients)
    const settings = h.props.autoTestSettings
    return Card(h).children(
      CardHeader(h).children(
        CardTitle(h).children("Alerts"),
        CardDescription(h).children("Who gets an email when this fails twice in a row, and when it recovers."),
      ),
      CardContent(h).children(
        sx(h.form.attr("novalidate", "true").attr("aria-label", "Alert recipients").on("submit", () => AlertSettingsMessage.SubmittedEmails()), styles.form).children(
          sx(h.label, fieldStyles.label).children(
            "Email to",
            sx(h.textarea.attr("name", "emails").attr("placeholder", "oncall@example.com, you@example.com").attr("autocomplete", "email").attr("spellcheck", "false")
              .value(model.emails ?? saved).on("input", (payload) => AlertSettingsMessage.UpdatedEmails({ value: payload.value })), fieldStyles.input, styles.textarea),
          ),
          sx(h.div, styles.actions).children(
            Button(h, { type: "submit", disabled: saving }).children(saving ? "Saving…" : "Save recipients"),
            model.saved ? sx(h.p.attr("role", "status"), styles.saved).children("Saved.") : null,
          ),
          settings === null
            ? null
            : sx(h.label, styles.check).children(
              sx(h.input.attr("type", "checkbox").attr("name", "autoApplyFixes").checked(settings.autoApplyFixes === true).disabled(h.isRunning(SaveAutoApply))
                .on("change", (payload) => AlertSettingsMessage.ToggledAutoApply({ value: payload.checked })), styles.box),
              h.span.children(
                h.strong.children("Apply verified fixes automatically. "),
                sx(h.span, styles.muted).children(
                  "When this starts failing because the site changed, Ferrit's AI fixes the script if the fix passes two test runs, and tells you what changed. ",
                  "Expectations are never removed, and Undo is on the Script tab. Off: fixes wait for your approval.",
                ),
              ),
            ),
          model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
        ),
      ),
    )
  },
})

export const AlertSettings = Component.provide(AlertSettingsNoDeps, [SaveRecipients.layer, SaveAutoApply.layer, AlertRecipientsQuery.layer])
