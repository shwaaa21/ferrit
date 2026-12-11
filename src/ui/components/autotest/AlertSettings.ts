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
import { DeliveryGroupsQuery, MonitorDeliveryGroupsQuery, setMonitorGroups } from "../../api/deliveryGroups.ts"
import { AppRoute } from "../../routes.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card.ts"
import { fieldStyles } from "../fieldStyles.ts"

// Alerts for one monitor (M4, ADR-022): which of the team's delivery groups get
// an email when it fails twice in a row and when it recovers. Who is in each
// group is managed in Settings → Delivery groups. For auto tests, also whether
// an AI fix that passes two test runs is applied without waiting for approval
// (docs/auto-tests.md §6.4a).

export const AlertSettingsMessage = UiSchema.TaggedEnum({
  ToggledGroup: { groupId: Schema.String, on: Schema.Boolean },
  SucceededSaveGroups: {},
  FailedSaveGroups: { message: Schema.String },
  ToggledAutoApply: { value: Schema.Boolean },
  SucceededAutoApply: {},
  FailedAutoApply: { message: Schema.String },
})
export type AlertSettingsMessage = typeof AlertSettingsMessage.Type

const messageOf = (cause: unknown, fallback: string): string => cause instanceof ApiError ? cause.message : fallback

export class SaveMonitorGroups extends Command.Service<SaveMonitorGroups>()("alerts/SaveMonitorGroups", {
  args: { monitorId: Schema.String, teamId: Schema.String, groupIds: Schema.Array(Schema.String) },
  success: AlertSettingsMessage,
}) {
  static readonly layer = this.toLayer(({ monitorId, teamId, groupIds }) =>
    Effect.tryPromise({ try: () => setMonitorGroups(monitorId, groupIds), catch: (cause) => cause }).pipe(
      // Both views of the link: this monitor's groups, and each group's monitors.
      Effect.tap(() => Effect.andThen(MonitorDeliveryGroupsQuery.invalidate({ monitorId }), DeliveryGroupsQuery.invalidate({ teamId }))),
      Effect.match({
        onSuccess: () => AlertSettingsMessage.SucceededSaveGroups(),
        onFailure: (cause) => AlertSettingsMessage.FailedSaveGroups({ message: messageOf(cause, "Couldn't save the delivery groups") }),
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
  body: { display: "flex", flexDirection: "column", gap: 12, maxWidth: 560 },
  groups: { margin: 0, padding: 0, borderWidth: 0, display: "flex", flexDirection: "column", gap: 10 },
  group: { display: "flex", alignItems: "flex-start", gap: 10, fontSize: "0.875rem", color: tokens.fg, cursor: "pointer" },
  groupText: { display: "flex", flexDirection: "column", gap: 2, minWidth: 0 },
  muted: { margin: 0, fontSize: "0.8125rem", color: tokens.fgMuted, textWrap: "pretty", overflowWrap: "anywhere" },
  warning: { margin: 0, fontSize: "0.8125rem", color: tokens.warningText },
  link: { color: tokens.accentText, fontSize: "0.8125rem", fontWeight: 600 },
  check: { display: "flex", alignItems: "flex-start", gap: 10, marginTop: 8, paddingTop: 16, borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: tokens.border, fontSize: "0.875rem", color: tokens.fg, cursor: "pointer" },
  box: { marginTop: 3, width: 16, height: 16, accentColor: tokens.accentSolid, flexShrink: 0 },
})

export const AlertSettingsNoDeps = Html.component({
  name: "AlertSettings",
  props: Schema.Struct({
    monitorId: Schema.String,
    teamId: Schema.String,
    /** For auto tests: their settings, to switch auto-apply on or off. */
    autoTestSettings: Schema.NullOr(AutoTestSettingsSchema),
  }),
  model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
  message: AlertSettingsMessage,
  queries: {
    groups: { query: DeliveryGroupsQuery, args: ({ props }) => ({ teamId: props.teamId }) },
    used: { query: MonitorDeliveryGroupsQuery, args: ({ props }) => ({ monitorId: props.monitorId }) },
  },
}).make({
  init: () => ({ error: null }),
  update: {
    ToggledGroup: ($, { groupId, on }) => {
      if (!AsyncResult.isSuccess($.queries.used)) return $.model
      const current = $.queries.used.value
      const groupIds = on ? [...current.filter((id) => id !== groupId), groupId] : current.filter((id) => id !== groupId)
      return $.evolve({ error: null }).run(SaveMonitorGroups.make({ monitorId: $.props.monitorId, teamId: $.props.teamId, groupIds }))
    },
    SucceededSaveGroups: ($) => $.evolve({ error: null }),
    FailedSaveGroups: ($, { message }) => $.evolve({ error: message }),
    ToggledAutoApply: ($, { value }) =>
      $.props.autoTestSettings === null ? $.model : $.evolve({ error: null }).run(SaveAutoApply.make({ monitorId: $.props.monitorId, settings: { ...$.props.autoTestSettings, autoApplyFixes: value } })),
    SucceededAutoApply: ($) => $.evolve({ error: null }),
    FailedAutoApply: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const groups = h.queries.groups
    const used = h.queries.used
    const saving = h.isRunning(SaveMonitorGroups)
    const settings = h.props.autoTestSettings
    const manage = sx(h.a.attr("href", AppRoute.Settings.href({ search: { tab: "delivery" } })), styles.link)

    const groupList = (() => {
      if (!AsyncResult.isSuccess(groups) || !AsyncResult.isSuccess(used)) {
        const failed = groups._tag === "Failure" || used._tag === "Failure"
        return sx(h.p.attr("role", failed ? "alert" : "status"), failed ? fieldStyles.error : styles.muted).children(
          failed ? "Couldn't load the delivery groups." : "Loading…",
        )
      }
      if (groups.value.length === 0) {
        return sx(h.p, styles.muted).children("No delivery groups yet. ", manage.children("Create one in Settings → Delivery groups"), ".")
      }
      const chosen = new Set(used.value)
      return [
        sx(h.fieldset.attr("aria-label", "Delivery groups"), styles.groups).children(
          ...groups.value.map((group) =>
            sx(h.label.key(group.id), styles.group).children(
              sx(h.input.attr("type", "checkbox").attr("name", `group-${group.id}`).checked(chosen.has(group.id)).disabled(saving)
                .on("change", (payload) => AlertSettingsMessage.ToggledGroup({ groupId: group.id, on: payload.checked })), styles.box),
              sx(h.span, styles.groupText).children(
                h.strong.children(group.name),
                sx(h.span, styles.muted).children(group.emails.length === 0 ? "No one in this group yet" : group.emails.join(", ")),
              ),
            )
          ),
        ),
        chosen.size === 0
          ? sx(h.p.attr("role", "status"), styles.warning).children("No one is alerted when this monitor fails. Tick a group above.")
          : null,
        sx(h.p, styles.muted).children(manage.children("Manage delivery groups"), " to change who's in each group."),
      ]
    })()

    return Card(h).children(
      CardHeader(h).children(
        CardTitle(h).children("Alerts"),
        CardDescription(h).children("Which delivery groups get an email when this fails twice in a row, and when it recovers."),
      ),
      CardContent(h).children(
        sx(h.div, styles.body).children(
          groupList,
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

export const AlertSettings = Component.provide(AlertSettingsNoDeps, [SaveMonitorGroups.layer, SaveAutoApply.layer, DeliveryGroupsQuery.layer, MonitorDeliveryGroupsQuery.layer])
