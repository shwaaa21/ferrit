import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Redacted, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { ApiError } from "../../api/client.ts"
import { putSecret, removeSecret } from "../../api/autoTests.ts"
import { AutoTestOptionsQuery, TeamSecretsQuery } from "../../api/autoTestQueries.ts"
import { Button } from "../ui/button.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card.ts"
import { fieldStyles } from "../fieldStyles.ts"

// Team secrets for auto tests: names are listed, values are write-only. Used in
// scripts as {{secret.NAME}}; stored encrypted; never shown again.

const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/

// The value is held Redacted, so it never appears in the message log or DevTools.
const redact = (value: string): Redacted.Redacted<string> => Redacted.make(value)
const revealed = (value: Redacted.Redacted<string>): string => Redacted.value(value)

export const SecretsSettingsMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  UpdatedValue: { value: Schema.String },
  SubmittedSecret: {},
  SucceededSaveSecret: { name: Schema.String },
  FailedSaveSecret: { message: Schema.String },
  ClickedDelete: { name: Schema.String },
  ClickedCancelDelete: {},
  ClickedConfirmDelete: { name: Schema.String },
  SucceededDeleteSecret: {},
  FailedDeleteSecret: { message: Schema.String },
})
export type SecretsSettingsMessage = typeof SecretsSettingsMessage.Type

const apiMessage = (cause: unknown, fallback: string): string => cause instanceof ApiError ? cause.message : fallback

export class SaveSecret extends Command.Service<SaveSecret>()("secrets/SaveSecret", {
  args: { teamId: Schema.String, name: Schema.String, value: Schema.Redacted(Schema.String) },
  success: SecretsSettingsMessage,
}) {
  static readonly layer = this.toLayer(({ teamId, name, value }) =>
    Effect.tryPromise({ try: () => putSecret(teamId, name, Redacted.value(value)), catch: (cause) => cause }).pipe(
      Effect.tap(() => TeamSecretsQuery.invalidate({ teamId })),
      Effect.match({
        onSuccess: () => SecretsSettingsMessage.SucceededSaveSecret({ name }),
        onFailure: (cause) => SecretsSettingsMessage.FailedSaveSecret({ message: apiMessage(cause, "Couldn't save the secret") }),
      }),
    )
  )
}

export class DeleteSecret extends Command.Service<DeleteSecret>()("secrets/DeleteSecret", {
  args: { teamId: Schema.String, name: Schema.String },
  success: SecretsSettingsMessage,
}) {
  static readonly layer = this.toLayer(({ teamId, name }) =>
    Effect.tryPromise({ try: () => removeSecret(teamId, name), catch: (cause) => cause }).pipe(
      Effect.tap(() => TeamSecretsQuery.invalidate({ teamId })),
      Effect.match({
        onSuccess: () => SecretsSettingsMessage.SucceededDeleteSecret(),
        onFailure: (cause) => SecretsSettingsMessage.FailedDeleteSecret({ message: apiMessage(cause, "Couldn't delete the secret") }),
      }),
    )
  )
}

const styles = stylex.create({
  list: { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column" },
  row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, paddingTop: 8, paddingBottom: 8, borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: tokens.border },
  name: { fontFamily: tokens.fontMono, fontSize: "0.8125rem", color: tokens.fg },
  meta: { fontSize: "0.75rem", color: tokens.fgMuted },
  rowActions: { display: "flex", alignItems: "center", gap: 8 },
  confirm: { fontSize: "0.8125rem", color: tokens.dangerText },
  form: { display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 12, marginTop: 16 },
  field: { minWidth: 220 },
  muted: { margin: 0, fontSize: "0.875rem", color: tokens.fgMuted },
  code: { fontFamily: tokens.fontMono, fontSize: "0.8125rem" },
  saved: { margin: 0, fontSize: "0.8125rem", color: tokens.successText },
})

export const SecretsSettingsNoDeps = Html.component({
  name: "SecretsSettings",
  props: Schema.Struct({ teamId: Schema.String }),
  model: Schema.Struct({
    name: Schema.String,
    value: Schema.Redacted(Schema.String),
    error: Schema.NullOr(Schema.String),
    saved: Schema.NullOr(Schema.String),
    confirming: Schema.NullOr(Schema.String),
  }),
  message: SecretsSettingsMessage,
  queries: {
    secrets: { query: TeamSecretsQuery, args: ({ props }) => ({ teamId: props.teamId }) },
    options: { query: AutoTestOptionsQuery, args: () => ({}) },
  },
}).make({
  init: () => ({ name: "", value: redact(""), error: null, saved: null, confirming: null }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value.toUpperCase().replace(/[^A-Z0-9_]/g, "_"), saved: null }),
    UpdatedValue: ($, { value }) => $.evolve({ value: redact(value), saved: null }),
    SubmittedSecret: ($) => {
      const name = $.model.name.trim()
      if (!SECRET_NAME.test(name)) return $.evolve({ error: "Use capital letters, digits and underscores, starting with a letter, e.g. SHOP_PASSWORD." })
      if (revealed($.model.value) === "") return $.evolve({ error: "Enter the secret's value." })
      return $.evolve({ error: null }).run(SaveSecret.make({ teamId: $.props.teamId, name, value: $.model.value }))
    },
    SucceededSaveSecret: ($, { name }) => $.evolve({ name: "", value: redact(""), error: null, saved: name }),
    FailedSaveSecret: ($, { message }) => $.evolve({ error: message }),
    ClickedDelete: ($, { name }) => $.evolve({ confirming: name }),
    ClickedCancelDelete: ($) => $.evolve({ confirming: null }),
    ClickedConfirmDelete: ($, { name }) => $.evolve({ confirming: null }).run(DeleteSecret.make({ teamId: $.props.teamId, name })),
    SucceededDeleteSecret: ($) => $.evolve({ error: null }),
    FailedDeleteSecret: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const options = h.queries.options
    const available = !AsyncResult.isSuccess(options) || options.value.secrets
    const secrets = h.queries.secrets
    const saving = h.isRunning(SaveSecret)
    return Card(h).children(
      CardHeader(h).children(
        CardTitle(h).children("Secrets"),
        CardDescription(h).children(
          "Passwords and tokens your auto tests type in. Use them in a script as ",
          sx(h.code, styles.code).children("{{secret.NAME}}"),
          ". Values are stored encrypted and can't be viewed again, only replaced or deleted.",
        ),
      ),
      CardContent(h).children(
        !available
          ? sx(h.p.attr("role", "alert"), fieldStyles.error).children("Secrets aren't available on this server (it has no encryption key set).")
          : AsyncResult.isSuccess(secrets)
          ? secrets.value.length === 0
            ? sx(h.p, styles.muted).children("No secrets yet.")
            : sx(h.ul.attr("aria-label", "Secrets"), styles.list).children(
              ...secrets.value.map((secret) =>
                sx(h.li.key(secret.name), styles.row).children(
                  h.div.children(
                    sx(h.div, styles.name).children(secret.name),
                    sx(h.div, styles.meta).children(`Updated ${new Date(secret.updatedAt).toLocaleString()}`),
                  ),
                  model.confirming === secret.name
                    ? sx(h.div, styles.rowActions).children(
                      sx(h.span, styles.confirm).children("Auto tests using it will fail."),
                      Button(h, { variant: "outline", size: "sm" }).on("click", SecretsSettingsMessage.ClickedConfirmDelete({ name: secret.name })).children("Delete"),
                      Button(h, { variant: "ghost", size: "sm" }).on("click", SecretsSettingsMessage.ClickedCancelDelete()).children("Keep"),
                    )
                    : Button(h, { variant: "ghost", size: "sm" }).attr("aria-label", `Delete ${secret.name}`).on("click", SecretsSettingsMessage.ClickedDelete({ name: secret.name })).children("Delete"),
                )
              ),
            )
          : sx(h.p, styles.muted).children(secrets._tag === "Failure" ? "Couldn't load secrets." : "Loading secrets…"),
        available
          ? sx(h.form.attr("novalidate", "true").attr("aria-label", "Add a secret").on("submit", () => SecretsSettingsMessage.SubmittedSecret()), styles.form).children(
            sx(h.label, fieldStyles.label, styles.field).children(
              "Name",
              sx(h.input.attr("name", "name").attr("aria-label", "Secret name").attr("placeholder", "SHOP_PASSWORD").attr("autocomplete", "off").value(model.name)
                .on("input", (payload) => SecretsSettingsMessage.UpdatedName({ value: payload.value })), fieldStyles.input, fieldStyles.inputMono),
            ),
            sx(h.label, fieldStyles.label, styles.field).children(
              "Value",
              sx(h.input.attr("name", "value").attr("aria-label", "Secret value").attr("type", "password").attr("autocomplete", "new-password").value(revealed(model.value))
                .on("input", (payload) => SecretsSettingsMessage.UpdatedValue({ value: payload.value })), fieldStyles.input),
            ),
            Button(h, { type: "submit", disabled: saving }).children(saving ? "Saving…" : "Save secret"),
          )
          : null,
        model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
        model.saved === null ? null : sx(h.p.attr("role", "status"), styles.saved).children(`Saved ${model.saved}.`),
      ),
    )
  },
})

export const SecretsSettings = Component.provide(SecretsSettingsNoDeps, [SaveSecret.layer, DeleteSecret.layer, TeamSecretsQuery.layer, AutoTestOptionsQuery.layer])
