import type { Html } from "@effect/ui/html"
import { Canvas } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { ApiError } from "../../api/client.ts"
import {
  finishRecording,
  recordingFrameUrl,
  RecordingViewSchema,
  sendRecorderInput,
  startRecording,
  startTidy,
  type AiJobView,
  type RecorderInputBody,
  type RecordingView,
} from "../../api/ai.ts"
import { putSecret } from "../../api/autoTests.ts"
import { Button } from "../ui/button.ts"
import { fieldStyles } from "../fieldStyles.ts"
import { eventRow, outcome, tokensText, type DescribeJob, type DescribeViewEvents } from "./DescribeIt.ts"

// "Record it" (docs/auto-tests.md §6.3): the site runs in a browser on the
// server and is shown here as a stream of frames. Clicks on the frame and text
// typed below become script lines by accessible name. A typed password becomes
// {{secret.NAME}}, with a button to save what was typed as that secret. When
// done, use the lines as they are, or let the AI tidy them (one job, replayed
// before it's offered). The page owns the state.

export const Recording = Schema.Struct({
  id: Schema.String,
  width: Schema.Number,
  height: Schema.Number,
  lines: Schema.Array(Schema.String),
  /** Frame counter: a new number fetches a new frame. */
  frame: Schema.Number,
  /** What the last input did, for the person recording. */
  note: Schema.NullOr(Schema.String),
  failed: Schema.Boolean,
  /** A dropdown was clicked: choose one of these. */
  selectOptions: Schema.Array(Schema.String),
  /** A password was typed into a field: save it as this secret. */
  secretName: Schema.NullOr(Schema.String),
  /** Finished: the browser is closed and `lines` is final. */
  finished: Schema.Boolean,
})
export type Recording = typeof Recording.Type

export const recordingFrom = (view: RecordingView, previous: Recording | null): Recording => ({
  id: view.id,
  width: view.viewport.width,
  height: view.viewport.height,
  lines: view.lines,
  frame: (previous?.frame ?? 0) + 1,
  note: view.step.error ?? view.step.notes.join(" ") ?? null,
  failed: view.step.status === "failed",
  selectOptions: view.step.selectOptions ?? [],
  secretName: view.step.secret?.name ?? previous?.secretName ?? null,
  finished: false,
})

export const RecordMessages = {
  SucceededStartRecording: { view: RecordingViewSchema },
  FailedStartRecording: { message: Schema.String },
  SucceededRecorderInput: { view: RecordingViewSchema },
  FailedRecorderInput: { message: Schema.String },
  CompletedWaitForFrame: { recordingId: Schema.String },
  SucceededFinishRecording: { script: Schema.String },
  FailedFinishRecording: { message: Schema.String },
  SucceededSaveRecordedSecret: { name: Schema.String },
  FailedSaveRecordedSecret: { message: Schema.String },
} as const

export interface RecordReplies<M> {
  readonly started: (view: RecordingView) => M
  readonly startFailed: (message: string) => M
  readonly recorded: (view: RecordingView) => M
  readonly recordFailed: (message: string) => M
  readonly frameDue: (recordingId: string) => M
  readonly finished: (script: string) => M
  readonly finishFailed: (message: string) => M
  readonly secretSaved: (name: string) => M
  readonly secretFailed: (message: string) => M
  readonly tidyStarted: (job: AiJobView) => M
  readonly tidyFailed: (message: string, needsSetup: boolean) => M
}

const messageOf = (cause: unknown, fallback: string): string => cause instanceof ApiError ? cause.message : fallback

export const startRecordingCommand = <M>(r: RecordReplies<M>) => (args: { teamId: string; startUrl: string; browser: string; device: string }) =>
  Effect.tryPromise({ try: () => startRecording(args.teamId, args), catch: (cause) => cause }).pipe(
    Effect.match({ onSuccess: r.started, onFailure: (cause) => r.startFailed(messageOf(cause, "Couldn't start recording")) }),
  )

export const recorderInputCommand = <M>(r: RecordReplies<M>) => (args: { recordingId: string; input: RecorderInputBody }) =>
  Effect.tryPromise({ try: () => sendRecorderInput(args.recordingId, args.input), catch: (cause) => cause }).pipe(
    Effect.match({ onSuccess: r.recorded, onFailure: (cause) => r.recordFailed(messageOf(cause, "That didn't record")) }),
  )

/** How often the stream shows a new frame while recording. */
export const FRAME_EVERY_MS = 700

export const waitForFrameCommand = <M>(r: RecordReplies<M>) => (args: { recordingId: string }) =>
  Effect.sleep(`${FRAME_EVERY_MS} millis`).pipe(Effect.as(r.frameDue(args.recordingId)))

export const finishRecordingCommand = <M>(r: RecordReplies<M>) => (args: { recordingId: string }) =>
  Effect.tryPromise({ try: () => finishRecording(args.recordingId), catch: (cause) => cause }).pipe(
    Effect.match({ onSuccess: r.finished, onFailure: (cause) => r.finishFailed(messageOf(cause, "Couldn't finish recording")) }),
  )

export const saveSecretCommand = <M>(r: RecordReplies<M>) => (args: { teamId: string; name: string; value: string }) =>
  Effect.tryPromise({ try: () => putSecret(args.teamId, args.name, args.value), catch: (cause) => cause }).pipe(
    Effect.match({ onSuccess: () => r.secretSaved(args.name), onFailure: (cause) => r.secretFailed(messageOf(cause, "Couldn't save the secret")) }),
  )

export const startTidyCommand = <M>(r: RecordReplies<M>) => (args: { teamId: string; draft: string; browser: string; device: string }) =>
  Effect.tryPromise({ try: () => startTidy(args.teamId, args.draft, { browser: args.browser, device: args.device }), catch: (cause) => cause }).pipe(
    Effect.match({
      onSuccess: r.tidyStarted,
      onFailure: (cause) => r.tidyFailed(messageOf(cause, "Couldn't start the tidy-up"), cause instanceof ApiError && cause.tag === "AiNotConfigured"),
    }),
  )

// --- view -------------------------------------------------------------------------

const styles = stylex.create({
  wrap: { display: "flex", flexDirection: "column", gap: 14, paddingTop: 4 },
  intro: { margin: 0, fontSize: "0.875rem", color: tokens.fgMuted, maxWidth: 720, textWrap: "pretty" },
  row: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 },
  layout: { display: "flex", flexDirection: "column", gap: 12 },
  screen: {
    width: "100%",
    height: "auto",
    display: "block",
    cursor: "crosshair",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    borderRadius: tokens.radius,
    backgroundColor: "#fff",
  },
  side: { display: "grid", gridTemplateColumns: { default: "minmax(0, 1fr) minmax(0, 1fr)", "@media (max-width: 760px)": "1fr" }, gap: 12, alignItems: "start" },
  controls: { display: "flex", flexDirection: "column", gap: 10 },
  lines: {
    margin: 0, padding: 10, listStyle: "decimal inside", fontFamily: tokens.fontMono, fontSize: "0.75rem", lineHeight: 1.6, maxHeight: 360, overflowY: "auto",
    borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, borderRadius: tokens.radius, backgroundColor: tokens.bgSubtle, overflowWrap: "anywhere",
  },
  note: { margin: 0, fontSize: "0.8125rem", color: tokens.fgMuted },
  bad: { color: tokens.dangerText },
  typeRow: { display: "flex", gap: 8 },
  grow: { flexGrow: 1, minWidth: 0 },
  secret: { margin: 0, padding: 10, borderRadius: tokens.radius, backgroundColor: tokens.bgSubtle, fontSize: "0.8125rem", color: tokens.fg, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8 },
  mono: { fontFamily: tokens.fontMono },
  log: {
    margin: 0, padding: 12, listStyle: "none", display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflowY: "auto",
    borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, borderRadius: tokens.radius, backgroundColor: tokens.bgSubtle,
  },
})

export interface RecordState {
  readonly startUrl: string
  readonly recording: Recording | null
  readonly typed: string
  readonly error: string | null
  readonly needsSetup: boolean
  readonly available: boolean
  readonly aiAvailable: boolean
  readonly busy: boolean
  readonly secretSaved: string | null
  /** The AI's tidy-up of the finished recording, when asked for. */
  readonly job: DescribeJob | null
}

export interface RecordEvents<M> {
  readonly onStartUrl: (value: string) => M
  readonly onStart: () => M
  readonly onFrame: (x: number, y: number) => M
  readonly onTyped: (value: string) => M
  readonly onType: () => M
  readonly onKey: (key: string) => M
  readonly onOption: (option: string) => M
  readonly onSaveSecret: () => M
  readonly onFinish: () => M
  readonly onUseRecording: () => M
  readonly onTidy: () => M
  readonly onStop: () => M
  readonly onDiscard: () => M
  /** After the tidy-up: use its script, or start over. */
  readonly tidy: Pick<DescribeViewEvents<M>, "onUse" | "onStartOver">
}

export const RecordIt = <M>(h: Html.H<M>, state: RecordState, on: RecordEvents<M>) => {
  const recording = state.recording
  const errorLine = state.error === null ? null : sx(h.p.attr("role", "alert"), fieldStyles.error).children(state.error)

  if (recording === null) {
    return sx(h.div, styles.wrap).children(
      sx(h.p, styles.intro).children(
        "Click through your site here and each click, selection and bit of typing becomes a line of the script, written by what's on screen. ",
        "No AI is needed; you can ask it to tidy the result afterwards.",
      ),
      sx(h.label, fieldStyles.label).children(
        "Start page",
        sx(h.input.attr("name", "recordUrl").attr("type", "url").attr("placeholder", "https://shop.example.com").attr("spellcheck", "false")
          .value(state.startUrl).on("input", (payload) => on.onStartUrl(payload.value)), fieldStyles.input),
      ),
      !state.available ? sx(h.p.attr("role", "alert"), fieldStyles.error).children("Recording needs a browser runner on this server.") : null,
      sx(h.div, styles.row).children(Button(h, { disabled: !state.available || state.busy }).on("click", on.onStart()).children(state.busy ? "Opening the browser…" : "Start recording")),
      errorLine,
    )
  }

  const lines = sx(h.ol.attr("aria-label", "Recorded lines"), styles.lines).children(
    ...(recording.lines.length === 0 ? [h.li.children("…")] : recording.lines.map((line, i) => h.li.key(String(i)).children(line))),
  )

  if (recording.finished) {
    const job = state.job
    if (job !== null) {
      const rows = job.events.map((e) => eventRow(h, e.seq, e.event)).filter((row) => row !== null)
      const usage = tokensText(job)
      return sx(h.div, styles.wrap).children(
        sx(h.ul.attr("aria-label", "Progress").attr("aria-live", "polite"), styles.log).children(
          ...(rows.length === 0 ? [sx(h.li, styles.note).children("Tidying the recording…")] : rows),
        ),
        job.status === "running"
          ? sx(h.div, styles.row).children(Button(h, { variant: "outline" }).on("click", on.onStop()).children("Stop"), usage === undefined ? null : sx(h.span, styles.note).children(usage))
          : outcome(h, job, job.result?.script ?? recording.lines.join("\n"), on.tidy),
        errorLine,
      )
    }
    return sx(h.div, styles.wrap).children(
      sx(h.p.attr("role", "status"), styles.note).children(`Recorded ${recording.lines.length} ${recording.lines.length === 1 ? "line" : "lines"}.`),
      lines,
      sx(h.div, styles.row).children(
        Button(h).on("click", on.onUseRecording()).children("Use this script"),
        state.aiAvailable ? Button(h, { variant: "outline", disabled: state.busy }).on("click", on.onTidy()).children("Tidy it with AI") : null,
        Button(h, { variant: "ghost" }).on("click", on.onDiscard()).children("Discard"),
      ),
      sx(h.p, styles.note).children("Tidying groups the lines into steps, adds the checks a reviewer would want, and replays it before you see it. It uses your team's AI provider."),
      errorLine,
    )
  }

  const frame = (n: number) => Canvas.Image({ src: recordingFrameUrl(recording.id, n), x: 0, y: 0, width: recording.width, height: recording.height })
  return sx(h.div, styles.wrap).children(
    sx(h.div, styles.layout).children(
      sx(
        Canvas.view(h, {
          width: recording.width,
          height: recording.height,
          // The previous frame stays underneath while the next one loads.
          shapes: recording.frame > 1 ? [frame(recording.frame - 1), frame(recording.frame)] : [frame(recording.frame)],
          onPointerDown: ({ x, y }) => on.onFrame(Math.round(x), Math.round(y)),
        }).attr("aria-label", "The site being recorded. Click to record a click.").attr("role", "img"),
        styles.screen,
      ),
      sx(h.div, styles.side).children(sx(h.div, styles.controls).children(
        sx(h.form.attr("novalidate", "true").attr("aria-label", "Type into the page").on("submit", () => on.onType()), styles.typeRow).children(
          sx(h.input.attr("name", "typed").attr("placeholder", "Click a field, then type here").attr("autocomplete", "off").attr("spellcheck", "false")
            .value(state.typed).on("input", (payload) => on.onTyped(payload.value)), fieldStyles.input, styles.grow),
          Button(h, { type: "submit", disabled: state.busy }).children("Type"),
        ),
        sx(h.div, styles.row).children(
          ...["Enter", "Tab", "Escape"].map((key) => Button(h, { variant: "outline", size: "sm", disabled: state.busy }).on("click", on.onKey(key)).children(`Press ${key}`)),
        ),
        recording.selectOptions.length === 0
          ? null
          : sx(h.div.attr("aria-label", "Choose an option"), styles.row).children(
            ...recording.selectOptions.map((option) => Button(h, { variant: "outline", size: "sm" }).on("click", on.onOption(option)).children(option)),
          ),
        recording.note === null || recording.note === "" ? null : sx(h.p.attr("role", "status"), styles.note, recording.failed ? styles.bad : null).children(recording.note),
        recording.secretName === null || state.secretSaved === recording.secretName
          ? null
          : sx(h.div, styles.secret).children(
            h.span.children("The password went into the script as ", sx(h.span, styles.mono).children(`{{secret.${recording.secretName}}}`), ". Save what you typed as that secret, so runs can use it."),
            Button(h, { size: "sm" }).on("click", on.onSaveSecret()).children(`Save ${recording.secretName}`),
          ),
        sx(h.div, styles.row).children(Button(h, { disabled: state.busy }).on("click", on.onFinish()).children("Finish recording")),
      ), lines),
    ),
    errorLine,
  )
}
