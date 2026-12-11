import { Command, Component, UiSchema, View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { AsyncResult } from "effect/reactivity"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { ApiError } from "../../api/client.ts"
import { MonitorDetailQuery } from "../../api/autoTestQueries.ts"
import { ScriptVersionsQuery, TriageQuery, undoScript, type ScriptVersionView } from "../../api/history.ts"
import { Button } from "../ui/button.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../ui/card.ts"
import { fieldStyles } from "../fieldStyles.ts"

// An auto test's script history (docs/auto-tests.md §6.4a): who changed it —
// a person, or an AI fix (approved, or applied automatically) — and Undo, which
// restores the version before as a new version.

export const ScriptHistoryMessage = UiSchema.TaggedEnum({
  ClickedUndo: {},
  ClickedCancelUndo: {},
  ClickedConfirmUndo: {},
  SucceededUndo: {},
  FailedUndo: { message: Schema.String },
})
export type ScriptHistoryMessage = typeof ScriptHistoryMessage.Type

export class UndoScript extends Command.Service<UndoScript>()("history/UndoScript", {
  args: { monitorId: Schema.String },
  success: ScriptHistoryMessage,
}) {
  static readonly layer = this.toLayer(({ monitorId }) =>
    Effect.tryPromise({ try: () => undoScript(monitorId), catch: (cause) => cause }).pipe(
      Effect.tap(() => Effect.all([ScriptVersionsQuery.invalidate({ monitorId }), MonitorDetailQuery.invalidate({ id: monitorId }), TriageQuery.invalidate({ monitorId })])),
      Effect.match({
        onSuccess: () => ScriptHistoryMessage.SucceededUndo(),
        onFailure: (cause) => ScriptHistoryMessage.FailedUndo({ message: cause instanceof ApiError ? cause.message : "Couldn't undo" }),
      }),
    )
  )
}

const styles = stylex.create({
  list: { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column" },
  row: { display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 8, paddingTop: 8, paddingBottom: 8, borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: tokens.border, fontSize: "0.875rem", color: tokens.fg },
  version: { fontFamily: tokens.fontMono, fontSize: "0.8125rem", color: tokens.fgMuted, minWidth: 28 },
  who: { fontWeight: 500 },
  note: { color: tokens.fgMuted },
  when: { marginLeft: "auto", fontSize: "0.75rem", color: tokens.fgMuted },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 12 },
  confirm: { fontSize: "0.8125rem", color: tokens.fg },
})

export const authorLabel = (version: ScriptVersionView): string =>
  version.author.kind === "user" ? "Edited" : version.author.approvedByUserId === undefined ? "AI fix, applied automatically" : "AI fix, approved"

export const ScriptHistoryNoDeps = Html.component({
  name: "ScriptHistory",
  props: Schema.Struct({ monitorId: Schema.String }),
  model: Schema.Struct({ confirming: Schema.Boolean, error: Schema.NullOr(Schema.String) }),
  message: ScriptHistoryMessage,
  queries: { versions: { query: ScriptVersionsQuery, args: ({ props }) => ({ monitorId: props.monitorId }) } },
}).make({
  init: () => ({ confirming: false, error: null }),
  update: {
    ClickedUndo: ($) => $.evolve({ confirming: true, error: null }),
    ClickedCancelUndo: ($) => $.evolve({ confirming: false }),
    ClickedConfirmUndo: ($) => $.evolve({ confirming: false }).run(UndoScript.make({ monitorId: $.props.monitorId })),
    SucceededUndo: ($) => $.evolve({ error: null }),
    FailedUndo: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const query = h.queries.versions
    if (!AsyncResult.isSuccess(query) || query.value.length === 0) return View.text("")
    const versions = query.value
    const [latest, previous] = versions
    const undoing = h.isRunning(UndoScript)
    return Card(h).children(
      CardHeader(h).children(
        CardTitle(h).children("History"),
        CardDescription(h).children("Every version of this script, newest first."),
      ),
      CardContent(h).children(
        sx(h.ol.attr("aria-label", "Script versions"), styles.list).children(
          ...versions.map((v) =>
            sx(h.li.key(String(v.version)), styles.row).children(
              sx(h.span, styles.version).children(`v${v.version}`),
              sx(h.span, styles.who).children(authorLabel(v)),
              v.note === undefined ? null : sx(h.span, styles.note).children(`— ${v.note}`),
              sx(h.span, styles.when).children(new Date(v.createdAt).toLocaleString()),
            )
          ),
        ),
        latest === undefined || previous === undefined
          ? null
          : model.confirming
          ? sx(h.div, styles.actions).children(
            sx(h.span, styles.confirm).children(`Go back to version ${previous.version}?`),
            Button(h, { size: "sm", disabled: undoing }).on("click", ScriptHistoryMessage.ClickedConfirmUndo()).children("Undo"),
            Button(h, { variant: "ghost", size: "sm" }).on("click", ScriptHistoryMessage.ClickedCancelUndo()).children("Keep"),
          )
          : sx(h.div, styles.actions).children(
            Button(h, { variant: "outline", disabled: undoing }).on("click", ScriptHistoryMessage.ClickedUndo()).children(undoing ? "Undoing…" : `Undo the last change (back to v${previous.version})`),
          ),
        model.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(model.error),
      ),
    )
  },
})

export const ScriptHistory = Component.provide(ScriptHistoryNoDeps, [UndoScript.layer, ScriptVersionsQuery.layer])
