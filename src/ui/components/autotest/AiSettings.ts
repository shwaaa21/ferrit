import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Redacted, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { ApiError } from "../../api/client.ts"
import { ProviderIdSchema, removeTeamAi, saveTeamAi, TeamAiQuery, type TeamAiView } from "../../api/ai.ts"
import { ratingFor } from "../../../domain/ai/ModelChoice.ts"
import { Badge } from "../ui/badge.ts"
import { Button } from "../ui/button.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card.ts"
import { fieldStyles } from "../fieldStyles.ts"

// Settings → AI (docs/auto-tests.md §6.5): the team's own AI provider account,
// used to write auto tests from a description and to suggest fixes. The key is
// tried before it's saved, stored encrypted, and only its last four characters
// come back. Teams pick any model; Ferrit labels how well each has done.

const redact = (value: string): Redacted.Redacted<string> => Redacted.make(value)

export const AiSettingsMessage = UiSchema.TaggedEnum({
  SelectedProvider: { value: ProviderIdSchema },
  UpdatedModel: { value: Schema.String },
  UpdatedBaseUrl: { value: Schema.String },
  UpdatedKey: { value: Schema.String },
  SubmittedAi: {},
  SucceededSaveAi: {},
  FailedSaveAi: { message: Schema.String },
  ClickedRemove: {},
  ClickedCancelRemove: {},
  ClickedConfirmRemove: {},
  SucceededRemoveAi: {},
  FailedRemoveAi: { message: Schema.String },
})
export type AiSettingsMessage = typeof AiSettingsMessage.Type

const apiMessage = (cause: unknown, fallback: string): string => cause instanceof ApiError ? cause.message : fallback

export class SaveAi extends Command.Service<SaveAi>()("ai/SaveAi", {
  args: { teamId: Schema.String, provider: Schema.String, model: Schema.String, baseUrl: Schema.String, apiKey: Schema.Redacted(Schema.String) },
  success: AiSettingsMessage,
}) {
  static readonly layer = this.toLayer(({ teamId, provider, model, baseUrl, apiKey }) =>
    Effect.tryPromise({
      try: () => {
        const key = Redacted.value(apiKey)
        return saveTeamAi(teamId, { provider, model, ...(baseUrl === "" ? {} : { baseUrl }), ...(key === "" ? {} : { apiKey: key }) })
      },
      catch: (cause) => cause,
    }).pipe(
      Effect.tap(() => TeamAiQuery.invalidate({ teamId })),
      Effect.match({
        onSuccess: () => AiSettingsMessage.SucceededSaveAi(),
        onFailure: (cause) => AiSettingsMessage.FailedSaveAi({ message: apiMessage(cause, "Couldn't save the AI settings") }),
      }),
    )
  )
}

export class RemoveAi extends Command.Service<RemoveAi>()("ai/RemoveAi", {
  args: { teamId: Schema.String },
  success: AiSettingsMessage,
}) {
  static readonly layer = this.toLayer(({ teamId }) =>
    Effect.tryPromise({ try: () => removeTeamAi(teamId), catch: (cause) => cause }).pipe(
      Effect.tap(() => TeamAiQuery.invalidate({ teamId })),
      Effect.match({
        onSuccess: () => AiSettingsMessage.SucceededRemoveAi(),
        onFailure: (cause) => AiSettingsMessage.FailedRemoveAi({ message: apiMessage(cause, "Couldn't remove the key") }),
      }),
    )
  )
}

const RATING_TEXT = {
  recommended: { label: "Recommended", hint: "Passes Ferrit's evaluation set well." },
  works: { label: "Works", hint: "Passes Ferrit's evaluation set." },
  untested: { label: "Untested", hint: "Not yet run against Ferrit's evaluation set: results may vary." },
} as const

const styles = stylex.create({
  form: { display: "flex", flexDirection: "column", gap: 14, maxWidth: 560 },
  row: { display: "flex", flexWrap: "wrap", gap: 12 },
  grow: { flexGrow: 1, minWidth: 220 },
  current: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, margin: 0, marginBottom: 16, fontSize: "0.875rem", color: tokens.fg },
  mono: { fontFamily: tokens.fontMono, fontSize: "0.8125rem" },
  muted: { margin: 0, fontSize: "0.8125rem", color: tokens.fgMuted, textWrap: "pretty" },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 },
  confirm: { fontSize: "0.8125rem", color: tokens.dangerText },
  saved: { margin: 0, fontSize: "0.8125rem", color: tokens.successText },
  privacy: { margin: 0, marginTop: 20, paddingTop: 16, borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: tokens.border, fontSize: "0.8125rem", color: tokens.fgMuted, textWrap: "pretty" },
})

type Provider = TeamAiView["providers"][number]["id"]

/** What the form shows: the person's edits, else what's saved, else the first provider and its suggested model. */
const effective = (model: { readonly provider: Provider | null; readonly model: string | null; readonly baseUrl: string | null }, view: TeamAiView | undefined) => {
  const provider = model.provider ?? view?.settings?.provider ?? view?.providers[0]?.id ?? "anthropic"
  const suggested = view?.providers.find((p) => p.id === provider)?.suggestedModel ?? ""
  const sameAsSaved = view?.settings?.provider === provider
  return {
    provider,
    model: model.model ?? (sameAsSaved ? view?.settings?.model : undefined) ?? suggested,
    baseUrl: model.baseUrl ?? (sameAsSaved ? view?.settings?.baseUrl : undefined) ?? "",
    hasSavedKey: sameAsSaved === true,
  }
}

export const AiSettingsNoDeps = Html.component({
  name: "AiSettings",
  props: Schema.Struct({ teamId: Schema.String }),
  model: Schema.Struct({
    provider: Schema.NullOr(ProviderIdSchema),
    model: Schema.NullOr(Schema.String),
    baseUrl: Schema.NullOr(Schema.String),
    apiKey: Schema.Redacted(Schema.String),
    error: Schema.NullOr(Schema.String),
    saved: Schema.Boolean,
    confirmingRemove: Schema.Boolean,
  }),
  message: AiSettingsMessage,
  queries: { ai: { query: TeamAiQuery, args: ({ props }) => ({ teamId: props.teamId }) } },
}).make({
  init: () => ({ provider: null, model: null, baseUrl: null, apiKey: redact(""), error: null, saved: false, confirmingRemove: false }),
  update: {
    SelectedProvider: ($, { value }) => $.evolve({ provider: value, model: null, baseUrl: null, saved: false }),
    UpdatedModel: ($, { value }) => $.evolve({ model: value, saved: false }),
    UpdatedBaseUrl: ($, { value }) => $.evolve({ baseUrl: value, saved: false }),
    UpdatedKey: ($, { value }) => $.evolve({ apiKey: redact(value), saved: false }),
    SubmittedAi: ($) => {
      const view = AsyncResult.isSuccess($.queries.ai) ? $.queries.ai.value : undefined
      const current = effective($.model, view)
      if (current.model.trim() === "") return $.evolve({ error: "Choose a model." })
      if (!current.hasSavedKey && Redacted.value($.model.apiKey).trim() === "") return $.evolve({ error: "Paste your API key." })
      return $.evolve({ error: null, saved: false }).run(SaveAi.make({
        teamId: $.props.teamId,
        provider: current.provider,
        model: current.model.trim(),
        baseUrl: current.baseUrl.trim(),
        apiKey: $.model.apiKey,
      }))
    },
    SucceededSaveAi: ($) => $.evolve({ provider: null, model: null, baseUrl: null, apiKey: redact(""), error: null, saved: true }),
    FailedSaveAi: ($, { message }) => $.evolve({ error: message }),
    ClickedRemove: ($) => $.evolve({ confirmingRemove: true }),
    ClickedCancelRemove: ($) => $.evolve({ confirmingRemove: false }),
    ClickedConfirmRemove: ($) => $.evolve({ confirmingRemove: false, saved: false }).run(RemoveAi.make({ teamId: $.props.teamId })),
    SucceededRemoveAi: ($) => $.evolve({ provider: null, model: null, baseUrl: null, apiKey: redact(""), error: null }),
    FailedRemoveAi: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const query = h.queries.ai
    const view = AsyncResult.isSuccess(query) ? query.value : undefined
    const unavailable = query._tag === "Failure"
    const current = effective(model, view)
    const saving = h.isRunning(SaveAi)
    const saved = view?.settings
    return Card(h).children(
      CardHeader(h).children(
        CardTitle(h).children("AI"),
        CardDescription(h).children(
          "Connect your team's own AI provider account to write auto tests from a description and get fix suggestions when one breaks. ",
          "Ferrit doesn't charge for AI: your provider bills you directly for what you use.",
        ),
      ),
      CardContent(h).children(
        unavailable
          ? sx(h.p.attr("role", "alert"), fieldStyles.error).children("AI settings aren't available on this server (it has no encryption key set).")
          : view === undefined
          ? sx(h.p, styles.muted).children("Loading…")
          : h.div.children(
            saved === undefined
              ? sx(h.p, styles.current).children("No AI provider connected yet. Everything else in Ferrit works without one.")
              : sx(h.p.attr("aria-label", "Connected provider"), styles.current).children(
                `Connected: ${view.providers.find((p) => p.id === saved.provider)?.label ?? saved.provider}, `,
                sx(h.span, styles.mono).children(saved.model),
                Badge(h, saved.rating === "recommended" ? "default" : "outline").attr("title", RATING_TEXT[saved.rating].hint).children(RATING_TEXT[saved.rating].label),
                sx(h.span, styles.mono).attr("aria-label", "Saved key").children(saved.keyHint),
              ),
            sx(h.form.attr("novalidate", "true").attr("aria-label", "AI provider").on("submit", () => AiSettingsMessage.SubmittedAi()), styles.form).children(
              sx(h.div, styles.row).children(
                sx(h.label, fieldStyles.label, styles.grow).children(
                  "Provider",
                  sx(h.select.attr("name", "provider").value(current.provider).on("change", (payload) => {
                    const id = view.providers.find((p) => p.id === payload.value)?.id
                    return id === undefined ? AiSettingsMessage.SelectedProvider({ value: current.provider }) : AiSettingsMessage.SelectedProvider({ value: id })
                  }), fieldStyles.select).children(
                    ...view.providers.map((p) => h.option.key(p.id).attr("value", p.id).children(p.label)),
                  ),
                ),
                sx(h.label, fieldStyles.label, styles.grow).children(
                  "Model",
                  sx(h.input.attr("name", "model").attr("autocomplete", "off").attr("spellcheck", "false").value(current.model)
                    .on("input", (payload) => AiSettingsMessage.UpdatedModel({ value: payload.value })), fieldStyles.input, fieldStyles.inputMono),
                ),
              ),
              current.provider === "openai-compatible"
                ? sx(h.label, fieldStyles.label).children(
                  "Endpoint",
                  sx(h.input.attr("name", "baseUrl").attr("type", "url").attr("placeholder", "https://llm.example.com/v1").value(current.baseUrl)
                    .on("input", (payload) => AiSettingsMessage.UpdatedBaseUrl({ value: payload.value })), fieldStyles.input),
                )
                : null,
              sx(h.label, fieldStyles.label).children(
                "API key",
                sx(h.input.attr("name", "apiKey").attr("type", "password").attr("autocomplete", "off").attr("spellcheck", "false")
                  .attr("placeholder", current.hasSavedKey ? `${saved?.keyHint ?? "••••"} (leave empty to keep)` : "Paste your key")
                  .value(Redacted.value(model.apiKey))
                  .on("input", (payload) => AiSettingsMessage.UpdatedKey({ value: payload.value })), fieldStyles.input, fieldStyles.inputMono),
              ),
              sx(h.p, styles.muted).children(
                `${RATING_TEXT[ratingFor(current.model)].label}: ${RATING_TEXT[ratingFor(current.model)].hint}`,
              ),
              sx(h.div, styles.actions).children(
                Button(h, { type: "submit", disabled: saving }).children(saving ? "Testing the key…" : saved === undefined ? "Connect" : "Save"),
                saved === undefined
                  ? null
                  : model.confirmingRemove
                  ? sx(h.span, styles.actions).children(
                    sx(h.span, styles.confirm).children("AI features stop working at once."),
                    Button(h, { variant: "outline", size: "sm" }).on("click", AiSettingsMessage.ClickedConfirmRemove()).children("Remove key"),
                    Button(h, { variant: "ghost", size: "sm" }).on("click", AiSettingsMessage.ClickedCancelRemove()).children("Keep"),
                  )
                  : Button(h, { variant: "ghost" }).on("click", AiSettingsMessage.ClickedRemove()).children("Remove key"),
              ),
              model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
              model.saved ? sx(h.p.attr("role", "status"), styles.saved).children("Saved. The key works.") : null,
            ),
            sx(h.p, styles.privacy).children(
              "While writing or fixing an auto test, Ferrit sends your provider the page's text structure and, sometimes, screenshots of the site being tested, under your own agreement with that provider. ",
              "Secret values are never sent: the AI only sees their names.",
            ),
          ),
      ),
    )
  },
})

export const AiSettings = Component.provide(AiSettingsNoDeps, [SaveAi.layer, RemoveAi.layer, TeamAiQuery.layer])
