import { Command, Component, UiSchema, View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { ApiError } from "../../api/client.ts"
import { MonitorDetailQuery } from "../../api/autoTestQueries.ts"
import { applyTriage, ScriptVersionsQuery, TriageQuery } from "../../api/history.ts"
import { AppRoute } from "../../routes.ts"
import { Button } from "../ui/button.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card.ts"
import { fieldStyles } from "../fieldStyles.ts"
import { ScriptDiff } from "./FixIt.ts"

// The AI's verdict on an auto test that started failing (docs/auto-tests.md
// §6.4a), on its Overview: site broken, or the site changed and here's a fix
// that passed a test run, applied with one click (or already applied, with Undo
// on the Script tab). Shown while it concerns the current script.

export const TriageCardMessage = UiSchema.TaggedEnum({
  ClickedApply: { triageId: Schema.String },
  SucceededApply: {},
  FailedApply: { message: Schema.String },
})
export type TriageCardMessage = typeof TriageCardMessage.Type

export class ApplyTriage extends Command.Service<ApplyTriage>()("triage/ApplyTriage", {
  args: { monitorId: Schema.String, triageId: Schema.String },
  success: TriageCardMessage,
}) {
  static readonly layer = this.toLayer(({ monitorId, triageId }) =>
    Effect.tryPromise({ try: () => applyTriage(monitorId, triageId), catch: (cause) => cause }).pipe(
      Effect.tap(() => Effect.all([TriageQuery.invalidate({ monitorId }), MonitorDetailQuery.invalidate({ id: monitorId }), ScriptVersionsQuery.invalidate({ monitorId })])),
      Effect.match({
        onSuccess: () => TriageCardMessage.SucceededApply(),
        onFailure: (cause) => TriageCardMessage.FailedApply({ message: cause instanceof ApiError ? cause.message : "Couldn't apply the fix" }),
      }),
    )
  )
}

const styles = stylex.create({
  body: { display: "flex", flexDirection: "column", gap: 12 },
  verdict: { margin: 0, fontSize: "0.9375rem", fontWeight: 600 },
  good: { color: tokens.successText },
  bad: { color: tokens.dangerText },
  explanation: { margin: 0, fontSize: "0.875rem", color: tokens.fg, textWrap: "pretty" },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 },
  muted: { margin: 0, fontSize: "0.8125rem", color: tokens.fgMuted },
  link: { fontSize: "0.875rem", color: tokens.accentText, fontWeight: 500 },
})

export const TriageCardNoDeps = Html.component({
  name: "TriageCard",
  props: Schema.Struct({ monitorId: Schema.String, script: Schema.String, failing: Schema.Boolean }),
  model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
  message: TriageCardMessage,
  queries: { triage: { query: TriageQuery, args: ({ props }) => ({ monitorId: props.monitorId }) } },
}).make({
  init: () => ({ error: null }),
  update: {
    ClickedApply: ($, { triageId }) => $.evolve({ error: null }).run(ApplyTriage.make({ monitorId: $.props.monitorId, triageId })),
    SucceededApply: ($) => $.evolve({ error: null }),
    FailedApply: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const query = h.queries.triage
    // Nothing to show is an empty text node: no box, no gap in the page's layout.
    const nothing = View.text("")
    if (!AsyncResult.isSuccess(query) || query.value === null) return nothing
    const triage = query.value
    const current = triage.proposedScript !== undefined && h.props.script === triage.proposedScript
    // Only while it's about the script as it is: failing on that script, or the fix now in place.
    if (triage.verdict === "unclear" || !(h.props.failing && h.props.script === triage.baseScript) && !current) return nothing
    const usage = `${triage.model} · ${(triage.inputTokens + triage.outputTokens).toLocaleString("en-GB")} tokens · ${new Date(triage.createdAt).toLocaleString()}`
    const header = CardHeader(h).children(CardTitle(h).children("AI triage"), CardDescription(h).children("What Ferrit's AI found when this auto test started failing."))
    if (triage.verdict === "site_broken") {
      return Card(h).children(header, CardContent(h).children(sx(h.div, styles.body).children(
        sx(h.p.attr("role", "status"), styles.verdict, styles.bad).children("The site looks broken, not the auto test."),
        sx(h.p, styles.explanation).children(triage.explanation),
        sx(h.p, styles.muted).children(usage),
      )))
    }
    const proposed = triage.proposedScript ?? ""
    const applying = h.isRunning(ApplyTriage)
    return Card(h).children(header, CardContent(h).children(sx(h.div, styles.body).children(
      sx(h.p.attr("role", "status"), styles.verdict, styles.good).children(
        triage.applied === "auto"
          ? "The site changed, so Ferrit updated the auto test. The fix passed two test runs."
          : triage.applied === "approved" || current
          ? "The site changed; the fix is applied."
          : "The site changed. This fix passed a test run:",
      ),
      sx(h.p, styles.explanation).children(triage.explanation),
      ScriptDiff(h, triage.baseScript, proposed),
      sx(h.div, styles.row).children(
        triage.applied === "no" && !current
          ? Button(h, { disabled: applying }).on("click", TriageCardMessage.ClickedApply({ triageId: triage.id })).children(applying ? "Applying…" : "Apply fix")
          : sx(h.a.attr("href", AppRoute.Monitor.href({ params: { id: h.props.monitorId }, search: { tab: "script" } })), styles.link).children("Script history and Undo →"),
        sx(h.span, styles.muted).children(usage),
      ),
      model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
    )))
  },
})

export const TriageCard = Component.provide(TriageCardNoDeps, [ApplyTriage.layer, TriageQuery.layer])
