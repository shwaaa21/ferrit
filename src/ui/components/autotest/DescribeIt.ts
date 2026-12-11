
import type { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { ApiError } from "../../api/client.ts"
import { AiJobViewSchema, AuthoringEventSchema, AuthoringResultSchema, fetchAiJob, RepairResultSchema, startAuthoring, stopAiJob, type AiJobView } from "../../api/ai.ts"
import { AppRoute } from "../../routes.ts"
import { Button } from "../ui/button.ts"
import { fieldStyles } from "../fieldStyles.ts"

// "Describe it" (docs/auto-tests.md §6.2): a start page and a goal in plain
// English; Ferrit's AI works through the site line by line while the person
// watches, then hands back a script that has already passed a replay. The page
// owns the state; this file has the commands and the view.

/** A job as the page keeps it: every event so far, not just the latest batch. */
export const DescribeJob = Schema.Struct({
  id: Schema.String,
  /** `author` (Describe it), `tidy` (Record it), `repair` (Suggest a fix). */
  kind: Schema.String,
  status: Schema.Literals(["running", "finished", "failed", "stopped"]),
  events: Schema.Array(Schema.Struct({ seq: Schema.Number, event: AuthoringEventSchema })),
  result: Schema.NullOr(AuthoringResultSchema),
  /** Suggest a fix: the script that failed, and the verdict. */
  baseScript: Schema.NullOr(Schema.String),
  repair: Schema.NullOr(RepairResultSchema),
  error: Schema.NullOr(Schema.String),
  draft: Schema.String,
})
export type DescribeJob = typeof DescribeJob.Type

/** Merges a poll's view into what the page has. */
export const mergeJob = (current: DescribeJob | null, view: AiJobView): DescribeJob => {
  const known = new Set(current?.id === view.id ? current.events.map((e) => e.seq) : [])
  const events = [
    ...(current?.id === view.id ? current.events : []),
    ...view.events.filter((e) => !known.has(e.seq)).map((e) => ({ seq: e.seq, event: e.event })),
  ]
  // A poll that was already on its way when the job stopped mustn't bring it back to life.
  const settled = current?.id === view.id && current.status !== "running"
  return {
    id: view.id,
    kind: view.kind,
    status: settled ? current.status : view.status,
    events,
    result: view.result ?? null,
    baseScript: view.baseScript ?? null,
    repair: view.repair ?? null,
    error: view.error?.message ?? null,
    draft: view.draft,
  }
}

export const lastSeq = (job: DescribeJob): number => job.events.at(-1)?.seq ?? 0

/** The messages these commands answer with; the page adds them to its own message enum. */
export const DescribeMessages = {
  SucceededStartJob: { job: AiJobViewSchema },
  FailedStartJob: { message: Schema.String, needsSetup: Schema.Boolean },
  PolledJob: { job: AiJobViewSchema },
  FailedPollJob: { message: Schema.String },
} as const

/** Wraps the page's message constructors, so these commands can answer in its terms. */
export interface DescribeReplies<M> {
  readonly started: (job: AiJobView) => M
  readonly startFailed: (message: string, needsSetup: boolean) => M
  readonly polled: (job: AiJobView) => M
  readonly pollFailed: (message: string) => M
}

const messageOf = (cause: unknown, fallback: string): string => cause instanceof ApiError ? cause.message : fallback

export const startCommand = <M>(replies: DescribeReplies<M>) =>
  (args: { teamId: string; startUrl: string; goal: string; hints: string; browser: string; device: string }) =>
    Effect.tryPromise({
      try: () => startAuthoring(args.teamId, { startUrl: args.startUrl, goal: args.goal, browser: args.browser, device: args.device, ...(args.hints === "" ? {} : { hints: args.hints }) }),
      catch: (cause) => cause,
    }).pipe(Effect.match({
      onSuccess: replies.started,
      onFailure: (cause) => replies.startFailed(messageOf(cause, "Couldn't start writing the auto test"), cause instanceof ApiError && cause.tag === "AiNotConfigured"),
    }))

/** Waits a moment, then fetches what happened since `after`. */
export const pollCommand = <M>(replies: DescribeReplies<M>) => (args: { jobId: string; after: number; delayMs: number }) =>
  Effect.sleep(`${args.delayMs} millis`).pipe(
    Effect.andThen(Effect.tryPromise({ try: () => fetchAiJob(args.jobId, args.after), catch: (cause) => cause })),
    Effect.match({ onSuccess: replies.polled, onFailure: (cause) => replies.pollFailed(messageOf(cause, "Lost track of the progress")) }),
  )

export const stopCommand = <M>(replies: DescribeReplies<M>) => (args: { jobId: string }) =>
  Effect.tryPromise({ try: () => stopAiJob(args.jobId), catch: (cause) => cause }).pipe(
    Effect.match({ onSuccess: replies.polled, onFailure: (cause) => replies.pollFailed(messageOf(cause, "Couldn't stop it")) }),
  )

export const POLL_EVERY_MS = 1000

// --- view -------------------------------------------------------------------------

const styles = stylex.create({
  wrap: { display: "flex", flexDirection: "column", gap: 14, paddingTop: 4 },
  intro: { margin: 0, fontSize: "0.875rem", color: tokens.fgMuted, maxWidth: 720, textWrap: "pretty" },
  goal: { minHeight: 96, resize: "vertical", lineHeight: 1.5 },
  hints: { minHeight: 56, resize: "vertical", lineHeight: 1.5 },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 },
  muted: { margin: 0, fontSize: "0.8125rem", color: tokens.fgMuted },
  link: { color: tokens.accentText },
  log: {
    margin: 0,
    padding: 12,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: 6,
    maxHeight: 360,
    overflowY: "auto",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    borderRadius: tokens.radius,
    backgroundColor: tokens.bgSubtle,
  },
  entry: { display: "flex", gap: 8, alignItems: "baseline", fontSize: "0.8125rem", color: tokens.fg },
  mark: { flexShrink: 0, width: 16, textAlign: "center", fontWeight: 700 },
  passed: { color: tokens.successText },
  failed: { color: tokens.dangerText },
  note: { color: tokens.fgMuted, fontStyle: "italic" },
  line: { fontFamily: tokens.fontMono, whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
  why: { color: tokens.fgMuted },
  outcome: { margin: 0, fontSize: "0.875rem", fontWeight: 600 },
  ready: { color: tokens.successText },
  notReady: { color: tokens.warningText },
  script: {
    margin: 0,
    padding: 12,
    fontFamily: tokens.fontMono,
    fontSize: "0.8125rem",
    lineHeight: 1.55,
    whiteSpace: "pre-wrap",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    borderRadius: tokens.radius,
  },
  assumptions: { margin: 0, paddingLeft: 18, fontSize: "0.8125rem", color: tokens.fg },
})

export interface DescribeViewState {
  readonly startUrl: string
  readonly goal: string
  readonly hints: string
  readonly job: DescribeJob | null
  readonly error: string | null
  readonly needsSetup: boolean
  /** Whether this server can write auto tests with AI at all. */
  readonly available: boolean
  readonly starting: boolean
}

export interface DescribeViewEvents<M> {
  readonly onStartUrl: (value: string) => M
  readonly onGoal: (value: string) => M
  readonly onHints: (value: string) => M
  readonly onStart: () => M
  readonly onStop: () => M
  readonly onUse: () => M
  readonly onStartOver: () => M
}

export const tokensText = (job: DescribeJob): string | undefined => {
  const usage = [...job.events].reverse().find((e) => e.event._tag === "Usage")
  if (usage?.event._tag !== "Usage") return undefined
  const { inputTokens, outputTokens, turns } = usage.event.usage
  return `${turns} AI ${turns === 1 ? "turn" : "turns"} · ${(inputTokens + outputTokens).toLocaleString("en-GB")} tokens on your provider`
}

export const eventRow = <M>(h: Html.H<M>, seq: number, event: DescribeJob["events"][number]["event"]) => {
  switch (event._tag) {
    case "Note":
      return sx(h.li.key(String(seq)), styles.entry, styles.note).children(sx(h.span.attr("aria-hidden", "true"), styles.mark).children("·"), event.text)
    case "LinePassed":
      return sx(h.li.key(String(seq)), styles.entry).children(
        sx(h.span.attr("aria-label", "Passed"), styles.mark, styles.passed).children("✓"),
        sx(h.span, styles.line).children(event.line),
      )
    case "LineFailed":
      return sx(h.li.key(String(seq)), styles.entry).children(
        sx(h.span.attr("aria-label", "Failed"), styles.mark, styles.failed).children("✗"),
        h.span.children(sx(h.span, styles.line).children(event.line), sx(h.span, styles.why).children(` — ${event.error}`)),
      )
    case "Checking":
      return sx(h.li.key(String(seq)), styles.entry).children(sx(h.span.attr("aria-hidden", "true"), styles.mark).children("↻"), `Checking the script from a fresh browser (try ${event.attempt})…`)
    case "CheckFailed":
      return sx(h.li.key(String(seq)), styles.entry).children(sx(h.span.attr("aria-label", "Failed"), styles.mark, styles.failed).children("✗"), sx(h.span, styles.why).children(event.message))
    case "Looked":
    case "Usage":
      return null
  }
}

export const DescribeIt = <M>(h: Html.H<M>, state: DescribeViewState, on: DescribeViewEvents<M>) => {
  const job = state.job
  const running = job?.status === "running"
  const result = job?.result ?? null
  const usage = job === null ? undefined : tokensText(job)

  const form = sx(h.div, styles.wrap).children(
    sx(h.p, styles.intro).children(
      "Say where to start and what a customer should be able to do. Ferrit's AI works through your site in a real browser, ",
      "one line at a time, and hands back a script that has already passed once. You review it before anything is saved.",
    ),
    sx(h.label, fieldStyles.label).children(
      "Start page",
      sx(h.input.attr("name", "startUrl").attr("type", "url").attr("inputmode", "url").attr("placeholder", "https://shop.example.com").attr("autocomplete", "url").attr("spellcheck", "false")
        .disabled(running).value(state.startUrl).on("input", (payload) => on.onStartUrl(payload.value)), fieldStyles.input),
    ),
    sx(h.label, fieldStyles.label).children(
      "What should it check?",
      sx(h.textarea.attr("name", "goal").attr("maxlength", "2000").disabled(running)
        .attr("placeholder", "Search for running shoes, add a pair in size 9 to the basket, and check the basket shows one item.")
        .value(state.goal).on("input", (payload) => on.onGoal(payload.value)), fieldStyles.input, styles.goal),
    ),
    sx(h.label, fieldStyles.label).children(
      "Hints (optional)",
      sx(h.textarea.attr("name", "hints").attr("maxlength", "2000").disabled(running)
        .attr("placeholder", "Log in with the test account. Don't go past the payment page.")
        .value(state.hints).on("input", (payload) => on.onHints(payload.value)), fieldStyles.input, styles.hints),
    ),
    !state.available
      ? sx(h.p.attr("role", "alert"), fieldStyles.error).children("Writing auto tests with AI isn't available on this server.")
      : null,
    sx(h.div, styles.actions).children(
      running
        ? Button(h, { variant: "outline" }).on("click", on.onStop()).children("Stop")
        : Button(h, { disabled: !state.available || state.starting }).on("click", on.onStart()).children(state.starting ? "Starting…" : job === null ? "Write it for me" : "Try again"),
      usage === undefined ? null : sx(h.span, styles.muted).children(usage),
    ),
    state.error === null
      ? null
      : sx(h.p.attr("role", "alert"), fieldStyles.error).children(
        state.error,
        state.needsSetup ? h.span.children(" ", sx(h.a.attr("href", AppRoute.Settings.href({ search: { tab: "ai" } })), styles.link).children("Open Settings → AI")) : null,
      ),
  )

  if (job === null || job.kind !== "author") return form

  const rows = job.events.map((e) => eventRow(h, e.seq, e.event)).filter((row) => row !== null)
  const script = result?.script ?? job.draft
  return sx(h.div, styles.wrap).children(
    form,
    sx(h.ul.attr("aria-label", "Progress").attr("aria-live", "polite"), styles.log).children(
      ...(rows.length === 0 ? [sx(h.li, styles.entry, styles.note).children("Opening the browser…")] : rows),
    ),
    running ? null : outcome(h, job, script, on),
  )
}

export const outcome = <M>(h: Html.H<M>, job: DescribeJob, script: string, on: Pick<DescribeViewEvents<M>, "onUse" | "onStartOver">) => {
  const result = job.result
  const ready = result?.outcome === "ready"
  const headline = ready
    ? `Ready: the script passed a replay from a fresh browser.`
    : job.status === "stopped"
    ? "Stopped. Here's what passed so far."
    : job.status === "failed"
    ? `It didn't finish: ${job.error ?? "something went wrong."}`
    : result?.outcome === "gave_up"
    ? `The AI couldn't do this: ${result.message ?? "no reason given."}`
    : `Not finished: ${result?.message ?? "it ran out of time."}`
  return sx(h.div, styles.wrap).children(
    sx(h.p.attr("role", "status"), styles.outcome, ready ? styles.ready : styles.notReady).children(headline),
    result?.summary === undefined || result.summary === "" ? null : sx(h.p, styles.muted).children(result.summary),
    result === null || result.assumptions.length === 0
      ? null
      : h.div.children(
        sx(h.p, styles.muted).children("Check these assumptions:"),
        sx(h.ul, styles.assumptions).children(...result.assumptions.map((a, i) => h.li.key(String(i)).children(a))),
      ),
    script.trim() === "" ? null : sx(h.pre.attr("aria-label", "Script"), styles.script).children(script),
    sx(h.div, styles.actions).children(
      script.trim() === "" ? null : Button(h, ready ? {} : { variant: "outline" }).on("click", on.onUse()).children(ready ? "Use this script" : "Use this draft"),
      Button(h, { variant: "ghost" }).on("click", on.onStartOver()).children("Start over"),
    ),
  )
}

