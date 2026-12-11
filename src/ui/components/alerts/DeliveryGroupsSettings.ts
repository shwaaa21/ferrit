import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { ApiError } from "../../api/client.ts"
import {
  createDeliveryGroup,
  deleteDeliveryGroup,
  DeliveryGroupsQuery,
  DeliveryGroupViewSchema,
  MonitorDeliveryGroupsQuery,
  setDeliveryGroupMonitors,
  updateDeliveryGroup,
} from "../../api/deliveryGroups.ts"
import { allLookLikeEmails, parseEmails } from "../../lib/emails.ts"
import { Button } from "../ui/button.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card.ts"
import { fieldStyles } from "../fieldStyles.ts"

// Settings → Delivery groups (ADR-022): a team's named lists of who gets
// alerts, and which monitors use each list. Monitors can also pick their groups
// on their own Settings tab; both edit the same links.

const messageOf = (cause: unknown, fallback: string): string => cause instanceof ApiError ? cause.message : fallback
const BAD_EMAILS = "Enter email addresses, separated by commas."

const GroupInput = Schema.Struct({
  name: Schema.String,
  emails: Schema.Array(Schema.String),
  addToNewMonitors: Schema.Boolean,
})

const MonitorOption = Schema.Struct({ id: Schema.String, name: Schema.String })
type MonitorOption = typeof MonitorOption.Type

/** Refreshes the team's groups, and the groups of every monitor whose links may have changed. */
const refresh = (teamId: string, monitorIds: ReadonlyArray<string>) =>
  Effect.andThen(
    DeliveryGroupsQuery.invalidate({ teamId }),
    Effect.forEach(new Set(monitorIds), (monitorId) => MonitorDeliveryGroupsQuery.invalidate({ monitorId }), { discard: true }),
  )

const styles = stylex.create({
  stack: { display: "flex", flexDirection: "column", gap: 16, maxWidth: 720 },
  form: { display: "flex", flexDirection: "column", gap: 12 },
  textarea: { minHeight: 64, resize: "vertical", lineHeight: 1.5 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 },
  check: { display: "flex", alignItems: "flex-start", gap: 10, fontSize: "0.875rem", color: tokens.fg, cursor: "pointer" },
  box: { marginTop: 3, width: 16, height: 16, accentColor: tokens.accentSolid, flexShrink: 0 },
  monitors: { margin: 0, padding: 0, borderWidth: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: 8 },
  legend: { padding: 0, marginBottom: 8, fontSize: "0.8125rem", fontWeight: 600, color: tokens.fg },
  muted: { margin: 0, fontSize: "0.8125rem", color: tokens.fgMuted, textWrap: "pretty", overflowWrap: "anywhere" },
  saved: { margin: 0, fontSize: "0.8125rem", color: tokens.successText },
  link: { backgroundColor: "transparent", borderWidth: 0, padding: 0, color: tokens.accentText, fontSize: "0.8125rem", fontWeight: 600, cursor: "pointer" },
})

const usedBySummary = (count: number, total: number): string =>
  total === 0 ? "No monitors yet" : count === total ? `All ${total} monitor${total === 1 ? "" : "s"}` : `${count} of ${total} monitors`

// --- one group ---------------------------------------------------------------------

export const DeliveryGroupCardMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  UpdatedEmails: { value: Schema.String },
  ToggledAddToNewMonitors: { value: Schema.Boolean },
  ToggledMonitor: { monitorId: Schema.String, on: Schema.Boolean },
  ClickedUseForAllMonitors: {},
  SubmittedGroup: {},
  SucceededSaveGroup: {},
  FailedSaveGroup: { message: Schema.String },
  ClickedDelete: {},
  ClickedCancelDelete: {},
  ClickedConfirmDelete: {},
  SucceededDeleteGroup: {},
  FailedDeleteGroup: { message: Schema.String },
})
export type DeliveryGroupCardMessage = typeof DeliveryGroupCardMessage.Type

export class SaveDeliveryGroup extends Command.Service<SaveDeliveryGroup>()("deliveryGroups/SaveDeliveryGroup", {
  args: {
    teamId: Schema.String,
    groupId: Schema.String,
    input: GroupInput,
    monitorIds: Schema.Array(Schema.String),
    /** The monitors that used the group before, so their views refresh too. */
    previousMonitorIds: Schema.Array(Schema.String),
  },
  success: DeliveryGroupCardMessage,
}) {
  static readonly layer = this.toLayer(({ teamId, groupId, input, monitorIds, previousMonitorIds }) =>
    Effect.tryPromise({
      try: async () => {
        await updateDeliveryGroup(groupId, input)
        await setDeliveryGroupMonitors(groupId, monitorIds)
      },
      catch: (cause) => cause,
    }).pipe(
      Effect.ensuring(refresh(teamId, [...monitorIds, ...previousMonitorIds])),
      Effect.match({
        onSuccess: () => DeliveryGroupCardMessage.SucceededSaveGroup(),
        onFailure: (cause) => DeliveryGroupCardMessage.FailedSaveGroup({ message: messageOf(cause, "Couldn't save the group") }),
      }),
    )
  )
}

export class DeleteDeliveryGroup extends Command.Service<DeleteDeliveryGroup>()("deliveryGroups/DeleteDeliveryGroup", {
  args: { teamId: Schema.String, groupId: Schema.String, monitorIds: Schema.Array(Schema.String) },
  success: DeliveryGroupCardMessage,
}) {
  // On success the card goes away with the refreshed list.
  static readonly layer = this.toLayer(({ teamId, groupId, monitorIds }) =>
    Effect.tryPromise({ try: () => deleteDeliveryGroup(groupId), catch: (cause) => cause }).pipe(
      Effect.tap(() => refresh(teamId, monitorIds)),
      Effect.match({
        onSuccess: () => DeliveryGroupCardMessage.SucceededDeleteGroup(),
        onFailure: (cause) => DeliveryGroupCardMessage.FailedDeleteGroup({ message: messageOf(cause, "Couldn't delete the group") }),
      }),
    )
  )
}

export const DeliveryGroupCardNoDeps = Html.component({
  name: "DeliveryGroupCard",
  props: Schema.Struct({
    teamId: Schema.String,
    group: DeliveryGroupViewSchema,
    monitors: Schema.Array(MonitorOption),
  }),
  // Each draft is null until edited: the card shows the saved group until then.
  model: Schema.Struct({
    name: Schema.NullOr(Schema.String),
    emails: Schema.NullOr(Schema.String),
    addToNewMonitors: Schema.NullOr(Schema.Boolean),
    monitorIds: Schema.NullOr(Schema.Array(Schema.String)),
    confirmingDelete: Schema.Boolean,
    saved: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  message: DeliveryGroupCardMessage,
}).make({
  init: () => ({ name: null, emails: null, addToNewMonitors: null, monitorIds: null, confirmingDelete: false, saved: false, error: null }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value, saved: false }),
    UpdatedEmails: ($, { value }) => $.evolve({ emails: value, saved: false }),
    ToggledAddToNewMonitors: ($, { value }) => $.evolve({ addToNewMonitors: value, saved: false }),
    ToggledMonitor: ($, { monitorId, on }) => {
      const current = $.model.monitorIds ?? $.props.group.monitorIds
      const next = on ? [...current.filter((id) => id !== monitorId), monitorId] : current.filter((id) => id !== monitorId)
      return $.evolve({ monitorIds: next, saved: false })
    },
    ClickedUseForAllMonitors: ($) => $.evolve({ monitorIds: $.props.monitors.map((m) => m.id), saved: false }),
    SubmittedGroup: ($) => {
      const group = $.props.group
      const name = ($.model.name ?? group.name).trim()
      if (name === "") return $.evolve({ error: "Give the group a name." })
      const emails = $.model.emails === null ? group.emails : parseEmails($.model.emails)
      if (!allLookLikeEmails(emails)) return $.evolve({ error: BAD_EMAILS })
      return $.evolve({ error: null }).run(SaveDeliveryGroup.make({
        teamId: $.props.teamId,
        groupId: group.id,
        input: { name, emails, addToNewMonitors: $.model.addToNewMonitors ?? group.addToNewMonitors },
        monitorIds: $.model.monitorIds ?? group.monitorIds,
        previousMonitorIds: group.monitorIds,
      }))
    },
    SucceededSaveGroup: ($) =>
      $.evolve({ name: null, emails: null, addToNewMonitors: null, monitorIds: null, saved: true, error: null }),
    FailedSaveGroup: ($, { message }) => $.evolve({ error: message }),
    ClickedDelete: ($) => $.evolve({ confirmingDelete: true }),
    ClickedCancelDelete: ($) => $.evolve({ confirmingDelete: false }),
    ClickedConfirmDelete: ($) =>
      $.evolve({ error: null }).run(DeleteDeliveryGroup.make({ teamId: $.props.teamId, groupId: $.props.group.id, monitorIds: $.props.group.monitorIds })),
    SucceededDeleteGroup: ($) => $.evolve({ confirmingDelete: false }),
    FailedDeleteGroup: ($, { message }) => $.evolve({ confirmingDelete: false, error: message }),
  },
  view: (h, model) => {
    const { group, monitors } = h.props
    const chosen = new Set(model.monitorIds ?? group.monitorIds)
    const saving = h.isRunning(SaveDeliveryGroup)
    const deleting = h.isRunning(DeleteDeliveryGroup)
    return Card(h).children(
      CardHeader(h).children(
        CardTitle(h).children(group.name),
        CardDescription(h).children(
          `${group.emails.length === 0 ? "No one yet" : group.emails.join(", ")} · ${usedBySummary(group.monitorIds.length, monitors.length)}`,
        ),
      ),
      CardContent(h).children(
        sx(h.form.attr("novalidate", "true").attr("aria-label", `Delivery group ${group.name}`).on("submit", () => DeliveryGroupCardMessage.SubmittedGroup()), styles.form).children(
          sx(h.label, fieldStyles.label).children(
            "Name",
            sx(h.input.attr("name", "name").attr("autocomplete", "off").value(model.name ?? group.name)
              .on("input", (payload) => DeliveryGroupCardMessage.UpdatedName({ value: payload.value })), fieldStyles.input),
          ),
          sx(h.label, fieldStyles.label).children(
            "Email to",
            sx(h.textarea.attr("name", "emails").attr("placeholder", "oncall@example.com, you@example.com").attr("spellcheck", "false")
              .value(model.emails ?? group.emails.join(", "))
              .on("input", (payload) => DeliveryGroupCardMessage.UpdatedEmails({ value: payload.value })), fieldStyles.input, styles.textarea),
          ),
          sx(h.label, styles.check).children(
            sx(h.input.attr("type", "checkbox").attr("name", "addToNewMonitors").checked(model.addToNewMonitors ?? group.addToNewMonitors)
              .on("change", (payload) => DeliveryGroupCardMessage.ToggledAddToNewMonitors({ value: payload.checked })), styles.box),
            h.span.children(h.strong.children("Add to new monitors. "), sx(h.span, styles.muted).children("Every monitor created from now on alerts this group.")),
          ),
          monitors.length === 0 ? null : sx(h.fieldset, styles.monitors).children(
            sx(h.legend, styles.legend).children("Monitors that alert this group"),
            ...monitors.map((monitor: MonitorOption) =>
              sx(h.label.key(monitor.id), styles.check).children(
                sx(h.input.attr("type", "checkbox").attr("name", `monitor-${monitor.id}`).checked(chosen.has(monitor.id))
                  .on("change", (payload) => DeliveryGroupCardMessage.ToggledMonitor({ monitorId: monitor.id, on: payload.checked })), styles.box),
                h.span.children(monitor.name),
              )
            ),
          ),
          sx(h.div, styles.row).children(
            Button(h, { type: "submit", disabled: saving || deleting }).children(saving ? "Saving…" : "Save group"),
            monitors.length === 0 || chosen.size === monitors.length
              ? null
              : sx(h.button.attr("type", "button"), styles.link).on("click", DeliveryGroupCardMessage.ClickedUseForAllMonitors()).children("Use for all monitors"),
            model.confirmingDelete
              ? [
                Button(h, { variant: "outline", size: "sm", disabled: deleting }).on("click", DeliveryGroupCardMessage.ClickedConfirmDelete()).children(deleting ? "Deleting…" : `Delete ${group.name}`),
                Button(h, { variant: "ghost", size: "sm" }).on("click", DeliveryGroupCardMessage.ClickedCancelDelete()).children("Keep"),
              ]
              : Button(h, { variant: "ghost", size: "sm" }).on("click", DeliveryGroupCardMessage.ClickedDelete()).children("Delete"),
            model.saved ? sx(h.p.attr("role", "status"), styles.saved).children("Saved.") : null,
          ),
          model.confirmingDelete && group.monitorIds.length > 0
            ? sx(h.p.attr("role", "status"), styles.muted).children(`${usedBySummary(group.monitorIds.length, monitors.length)} will stop alerting these people.`)
            : null,
          model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
        ),
      ),
    )
  },
})

export const DeliveryGroupCard = Component.provide(DeliveryGroupCardNoDeps, [SaveDeliveryGroup.layer, DeleteDeliveryGroup.layer])

// --- the tab ---------------------------------------------------------------------

export const DeliveryGroupsSettingsMessage = UiSchema.TaggedEnum({
  UpdatedNewName: { value: Schema.String },
  UpdatedNewEmails: { value: Schema.String },
  ToggledNewAddToNewMonitors: { value: Schema.Boolean },
  SubmittedNewGroup: {},
  SucceededCreateGroup: {},
  FailedCreateGroup: { message: Schema.String },
})
export type DeliveryGroupsSettingsMessage = typeof DeliveryGroupsSettingsMessage.Type

export class CreateDeliveryGroup extends Command.Service<CreateDeliveryGroup>()("deliveryGroups/CreateDeliveryGroup", {
  args: { teamId: Schema.String, input: GroupInput },
  success: DeliveryGroupsSettingsMessage,
}) {
  static readonly layer = this.toLayer(({ teamId, input }) =>
    Effect.tryPromise({ try: () => createDeliveryGroup(teamId, input), catch: (cause) => cause }).pipe(
      Effect.tap(() => DeliveryGroupsQuery.invalidate({ teamId })),
      Effect.match({
        onSuccess: () => DeliveryGroupsSettingsMessage.SucceededCreateGroup(),
        onFailure: (cause) => DeliveryGroupsSettingsMessage.FailedCreateGroup({ message: messageOf(cause, "Couldn't create the group") }),
      }),
    )
  )
}

export const DeliveryGroupsSettingsNoDeps = Html.component({
  name: "DeliveryGroupsSettings",
  props: Schema.Struct({
    teamId: Schema.String,
    /** The team's monitors, to choose which alert each group. */
    monitors: Schema.Array(MonitorOption),
  }),
  model: Schema.Struct({
    newName: Schema.String,
    newEmails: Schema.String,
    newAddToNewMonitors: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  message: DeliveryGroupsSettingsMessage,
  queries: { groups: { query: DeliveryGroupsQuery, args: ({ props }) => ({ teamId: props.teamId }) } },
}).make({
  init: () => ({ newName: "", newEmails: "", newAddToNewMonitors: false, error: null }),
  update: {
    UpdatedNewName: ($, { value }) => $.evolve({ newName: value }),
    UpdatedNewEmails: ($, { value }) => $.evolve({ newEmails: value }),
    ToggledNewAddToNewMonitors: ($, { value }) => $.evolve({ newAddToNewMonitors: value }),
    SubmittedNewGroup: ($) => {
      const name = $.model.newName.trim()
      if (name === "") return $.evolve({ error: "Give the group a name." })
      const emails = parseEmails($.model.newEmails)
      if (!allLookLikeEmails(emails)) return $.evolve({ error: BAD_EMAILS })
      return $.evolve({ error: null }).run(CreateDeliveryGroup.make({
        teamId: $.props.teamId,
        input: { name, emails, addToNewMonitors: $.model.newAddToNewMonitors },
      }))
    },
    SucceededCreateGroup: ($) => $.evolve({ newName: "", newEmails: "", newAddToNewMonitors: false, error: null }),
    FailedCreateGroup: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const groups = h.queries.groups
    const creating = h.isRunning(CreateDeliveryGroup)
    return sx(h.div, styles.stack).children(
      sx(h.p, styles.muted).children(
        "A delivery group is a list of people to alert. A monitor emails every group it uses when it fails twice in a row, and again when it recovers. ",
        "You can also choose a monitor's groups on its own Settings tab.",
      ),
      AsyncResult.isSuccess(groups)
        ? groups.value.length === 0
          ? sx(h.p, styles.muted).children("No delivery groups yet. Create the first one below.")
          : groups.value.map((group) => DeliveryGroupCard(h, { key: group.id, props: { teamId: h.props.teamId, group, monitors: h.props.monitors } }))
        : sx(h.p.attr("role", groups._tag === "Failure" ? "alert" : "status"), groups._tag === "Failure" ? fieldStyles.error : styles.muted).children(
          groups._tag === "Failure" ? "Couldn't load the delivery groups." : "Loading…",
        ),
      Card(h).children(
        CardHeader(h).children(
          CardTitle(h).children("New delivery group"),
          CardDescription(h).children("For example On-call, Marketing or Client: Acme."),
        ),
        CardContent(h).children(
          sx(h.form.attr("novalidate", "true").attr("aria-label", "New delivery group").on("submit", () => DeliveryGroupsSettingsMessage.SubmittedNewGroup()), styles.form).children(
            sx(h.label, fieldStyles.label).children(
              "Name",
              sx(h.input.attr("name", "newName").attr("autocomplete", "off").value(model.newName)
                .on("input", (payload) => DeliveryGroupsSettingsMessage.UpdatedNewName({ value: payload.value })), fieldStyles.input),
            ),
            sx(h.label, fieldStyles.label).children(
              "Email to",
              sx(h.textarea.attr("name", "newEmails").attr("placeholder", "oncall@example.com, you@example.com").attr("spellcheck", "false").value(model.newEmails)
                .on("input", (payload) => DeliveryGroupsSettingsMessage.UpdatedNewEmails({ value: payload.value })), fieldStyles.input, styles.textarea),
            ),
            sx(h.label, styles.check).children(
              sx(h.input.attr("type", "checkbox").attr("name", "newAddToNewMonitors").checked(model.newAddToNewMonitors)
                .on("change", (payload) => DeliveryGroupsSettingsMessage.ToggledNewAddToNewMonitors({ value: payload.checked })), styles.box),
              h.span.children(h.strong.children("Add to new monitors. "), sx(h.span, styles.muted).children("Every monitor created from now on alerts this group.")),
            ),
            sx(h.div, styles.row).children(
              Button(h, { type: "submit", disabled: creating }).children(creating ? "Creating…" : "Create group"),
            ),
            model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
          ),
        ),
      ),
    )
  },
})

export const DeliveryGroupsSettings = Component.provide(DeliveryGroupsSettingsNoDeps, [CreateDeliveryGroup.layer, DeliveryGroupsQuery.layer])
