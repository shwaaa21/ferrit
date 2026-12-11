import type { Html } from "@effect/ui/html"
import { Effect } from "effect"
import * as stylex from "@stylexjs/stylex"
import { diffLines } from "../../../domain/autotest/diffLines.ts"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { ApiError } from "../../api/client.ts"
import { startRepair } from "../../api/ai.ts"
import { AppRoute } from "../../routes.ts"
import { Button } from "../ui/button.ts"
import { fieldStyles } from "../fieldStyles.ts"
import { eventRow, tokensText, type DescribeJob, type DescribeReplies } from "./DescribeIt.ts"

// "Suggest a fix" (docs/auto-tests.md §6.4) on a failed run: the AI re-runs the
// auto test up to the failure and either proposes a minimal edit that passed a
// replay (shown as a diff, applied only when someone says so) or says the site
// itself is broken. The monitor page owns the state.

export const startFixCommand = <M>(replies: DescribeReplies<M>) => (args: { monitorId: string; checkId: string }) =>
  Effect.tryPromise({ try: () => startRepair(args.monitorId, args.checkId === "" ? undefined : args.checkId), catch: (cause) => cause }).pipe(
    Effect.match({
      onSuccess: replies.started,
      onFailure: (cause) =>
        replies.startFailed(cause instanceof ApiError ? cause.message : "Couldn't start looking for a fix", cause instanceof ApiError && cause.tag === "AiNotConfigured"),
    }),
  )

const styles = stylex.create({
  wrap: { display: "flex", flexDirection: "column", gap: 12, marginTop: 4 },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 },
  muted: { margin: 0, fontSize: "0.8125rem", color: tokens.fgMuted },
  link: { color: tokens.accentText },
  log: {
    margin: 0, padding: 12, listStyle: "none", display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflowY: "auto",
    borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, borderRadius: tokens.radius, backgroundColor: tokens.bgSubtle,
  },
  verdict: { margin: 0, fontSize: "0.9375rem", fontWeight: 600 },
  good: { color: tokens.successText },
  bad: { color: tokens.dangerText },
  neutral: { color: tokens.warningText },
  explanation: { margin: 0, fontSize: "0.875rem", color: tokens.fg, textWrap: "pretty" },
  diff: {
    margin: 0, padding: 0, listStyle: "none", fontFamily: tokens.fontMono, fontSize: "0.8125rem", lineHeight: 1.55,
    borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, borderRadius: tokens.radius, overflowX: "auto",
  },
  diffLine: { display: "flex", gap: 8, paddingLeft: 10, paddingRight: 10, whiteSpace: "pre" },
  added: { backgroundColor: "hsl(150 60% 45% / 0.14)", color: tokens.fg },
  removed: { backgroundColor: "hsl(0 80% 55% / 0.12)", color: tokens.fg, textDecoration: "line-through", textDecorationColor: tokens.fgMuted },
  sign: { width: 10, flexShrink: 0, color: tokens.fgMuted },
})

/** Two scripts, line by line: what an AI fix changed. */
export const ScriptDiff = <M>(h: Html.H<M>, before: string, after: string) =>
  sx(h.ul.attr("aria-label", "Changes"), styles.diff).children(
    ...diffLines(before, after).map((line, i) =>
      sx(h.li.key(String(i)), styles.diffLine, line.kind === "added" ? styles.added : line.kind === "removed" ? styles.removed : null).children(
        sx(h.span.attr("aria-label", line.kind === "added" ? "Added" : line.kind === "removed" ? "Removed" : "Unchanged"), styles.sign).children(
          line.kind === "added" ? "+" : line.kind === "removed" ? "−" : " ",
        ),
        line.text === "" ? " " : line.text,
      )
    ),
  )

export interface FixState {
  readonly job: DescribeJob | null
  readonly error: string | null
  readonly needsSetup: boolean
  /** Whether this server can suggest fixes at all. */
  readonly available: boolean
  readonly starting: boolean
  readonly applying: boolean
  readonly applied: boolean
}

export interface FixEvents<M> {
  readonly onStart: () => M
  readonly onStop: () => M
  readonly onApply: () => M
  readonly onDismiss: () => M
}

/** The "Suggest a fix" area under a failed run. */
export const FixPanel = <M>(h: Html.H<M>, state: FixState, on: FixEvents<M>) => {
  const job = state.job
  if (!state.available) return null
  const errorLine = state.error === null
    ? null
    : sx(h.p.attr("role", "alert"), fieldStyles.error).children(
      state.error,
      state.needsSetup ? h.span.children(" ", sx(h.a.attr("href", AppRoute.Settings.href({ search: { tab: "ai" } })), styles.link).children("Open Settings → AI")) : null,
    )
  if (job === null) {
    return sx(h.div, styles.wrap).children(
      sx(h.div, styles.row).children(
        Button(h, { variant: "outline", disabled: state.starting }).on("click", on.onStart()).children(state.starting ? "Starting…" : "Suggest a fix"),
        sx(h.span, styles.muted).children("The AI re-runs it up to the failure and works out whether the site changed or broke."),
      ),
      errorLine,
    )
  }
  const usage = tokensText(job)
  const rows = job.events.map((e) => eventRow(h, e.seq, e.event)).filter((row) => row !== null)
  const running = job.status === "running"
  return sx(h.div.attr("aria-label", "Fix suggestion"), styles.wrap).children(
    sx(h.ul.attr("aria-label", "Progress").attr("aria-live", "polite"), styles.log).children(
      ...(rows.length === 0 ? [sx(h.li, styles.muted).children("Re-running the auto test up to the failure…")] : rows),
    ),
    running
      ? sx(h.div, styles.row).children(
        Button(h, { variant: "outline" }).on("click", on.onStop()).children("Stop"),
        usage === undefined ? null : sx(h.span, styles.muted).children(usage),
      )
      : verdict(h, job, state, on),
    errorLine,
  )
}

const verdict = <M>(h: Html.H<M>, job: DescribeJob, state: FixState, on: FixEvents<M>) => {
  const repair = job.repair
  const usage = tokensText(job)
  const footer = sx(h.div, styles.row).children(
    Button(h, { variant: "ghost" }).on("click", on.onDismiss()).children("Dismiss"),
    usage === undefined ? null : sx(h.span, styles.muted).children(usage),
  )
  if (repair === null) {
    const why = job.status === "stopped" ? "Stopped." : `It didn't finish: ${job.error ?? "something went wrong."}`
    return sx(h.div, styles.wrap).children(sx(h.p.attr("role", "status"), styles.verdict, styles.neutral).children(why), footer)
  }
  if (repair.verdict === "site_broken") {
    return sx(h.div, styles.wrap).children(
      sx(h.p.attr("role", "status"), styles.verdict, styles.bad).children("The site looks broken, not the script."),
      sx(h.p, styles.explanation).children(repair.explanation),
      footer,
    )
  }
  if (repair.verdict === "unclear" || repair.script === undefined) {
    return sx(h.div, styles.wrap).children(
      sx(h.p.attr("role", "status"), styles.verdict, styles.neutral).children("No fix found."),
      sx(h.p, styles.explanation).children(repair.explanation),
      footer,
    )
  }
  return sx(h.div, styles.wrap).children(
    sx(h.p.attr("role", "status"), styles.verdict, styles.good).children(
      state.applied ? "Fix applied. Use Run now to see it pass." : "The site changed. This fix passed a test run:",
    ),
    sx(h.p, styles.explanation).children(repair.explanation),
    ScriptDiff(h, job.baseScript ?? "", repair.script),
    state.applied
      ? footer
      : sx(h.div, styles.row).children(
        Button(h, { disabled: state.applying }).on("click", on.onApply()).children(state.applying ? "Applying…" : "Apply fix"),
        Button(h, { variant: "ghost" }).on("click", on.onDismiss()).children("Dismiss"),
        usage === undefined ? null : sx(h.span, styles.muted).children(usage),
      ),
  )
}
