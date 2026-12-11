import * as stylex from "@stylexjs/stylex"
import type { Html } from "@effect/ui/html"
import type { AutoTestRun } from "../../api/autoTests.ts"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { Badge } from "../ui/badge.ts"

// One auto test run, step by step: what passed, where it failed and why, what
// the runner noted, and the evidence (screenshots, console, network).

const styles = stylex.create({
  wrap: { display: "flex", flexDirection: "column", gap: 16 },
  summary: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: "0.8125rem", color: tokens.fgMuted },
  step: { display: "flex", flexDirection: "column", gap: 2 },
  stepTitle: { margin: 0, marginBottom: 4, fontSize: "0.875rem", fontWeight: 600, color: tokens.fg },
  action: { display: "grid", gridTemplateColumns: "20px 44px 1fr auto", alignItems: "baseline", gap: 8, paddingTop: 3, paddingBottom: 3 },
  mark: { fontWeight: 700, textAlign: "center" },
  passed: { color: tokens.successText },
  failed: { color: tokens.dangerText },
  skipped: { color: tokens.fgMuted },
  line: { fontFamily: tokens.fontMono, fontSize: "0.75rem", color: tokens.fgMuted, textAlign: "right" },
  description: { fontFamily: tokens.fontMono, fontSize: "0.8125rem", color: tokens.fg, overflowWrap: "anywhere" },
  skippedText: { color: tokens.fgMuted },
  duration: { fontSize: "0.75rem", color: tokens.fgMuted, fontVariantNumeric: "tabular-nums" },
  note: { gridColumn: "3 / 5", fontSize: "0.75rem", color: tokens.fgMuted },
  error: { gridColumn: "3 / 5", fontSize: "0.8125rem", color: tokens.dangerText, fontWeight: 500 },
  shots: { display: "flex", flexWrap: "wrap", gap: 12 },
  videoFigure: { margin: 0, display: "flex", flexDirection: "column", gap: 6 },
  video: { width: "100%", maxWidth: 720, borderRadius: tokens.radiusSm, borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, backgroundColor: "#000" },
  shot: { display: "flex", flexDirection: "column", gap: 4, fontSize: "0.75rem", color: tokens.fgMuted, textDecoration: "none" },
  shotImage: { width: 240, height: 135, objectFit: "cover", objectPosition: "top", borderRadius: tokens.radiusSm, borderWidth: 1, borderStyle: "solid", borderColor: tokens.border },
  evidence: { fontSize: "0.8125rem", color: tokens.fgMuted },
  evidenceSummary: { cursor: "pointer", color: tokens.fg },
  evidenceList: { margin: 0, marginTop: 6, paddingLeft: 18, fontFamily: tokens.fontMono, fontSize: "0.75rem", overflowWrap: "anywhere" },
})

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`
const MARKS = { passed: "✓", failed: "✗", skipped: "–" } as const

export const AutoTestRunView = <M>(h: Html.H<M>, run: AutoTestRun) => {
  const { result } = run
  return sx(h.div.attr("aria-label", "Auto test run"), styles.wrap).children(
    sx(h.div, styles.summary).children(
      Badge(h, result.status === "passed" ? "up" : "down").children(result.status === "passed" ? "Passed" : "Failed"),
      h.span.children(`in ${seconds(result.durationMs)}`),
      result.browser === undefined ? null : h.span.children(`· ${result.browser}`),
      h.span.children(`· ${new Date(result.startedAt).toLocaleString()}`),
      result.finalUrl === undefined ? null : h.span.children(`· ended on ${result.finalUrl}`),
    ),
    ...result.steps.map((step, stepIndex) =>
      sx(h.section.key(`step-${stepIndex}`), styles.step).children(
        step.title === undefined ? null : sx(h.h4, styles.stepTitle).children(step.title),
        ...step.actions.map((action) =>
          sx(h.div.key(`line-${action.line}`).attr("data-status", action.status), styles.action).children(
            sx(h.span.attr("aria-label", action.status), styles.mark, styles[action.status]).children(MARKS[action.status]),
            sx(h.span, styles.line).children(String(action.line)),
            sx(h.span, styles.description, action.status === "skipped" && styles.skippedText).children(action.description),
            sx(h.span, styles.duration).children(action.status === "skipped" ? "" : seconds(action.durationMs)),
            ...action.notes.map((note, i) => sx(h.span.key(`note-${i}`), styles.note).children(note)),
            action.error === undefined ? null : sx(h.span.attr("role", "alert"), styles.error).children(action.error),
          )
        ),
      )
    ),
    result.screenshots.length === 0 ? null : sx(h.div, styles.shots).children(
      ...result.screenshots.map((shot) =>
        sx(h.a.key(shot.url).attr("href", shot.url).attr("target", "_blank").attr("rel", "noopener"), styles.shot).children(
          sx(h.img.attr("src", shot.url).attr("alt", `Screenshot "${shot.name}" at line ${shot.line}`).attr("loading", "lazy"), styles.shotImage),
          `${shot.name === "failure" ? "At the failure" : shot.name} · line ${shot.line}`,
        )
      ),
    ),
    result.videoUrl === undefined
      ? null
      : sx(h.figure, styles.videoFigure).children(
        sx(h.video.attr("src", result.videoUrl).attr("controls", "").attr("preload", "metadata").attr("aria-label", "Video of the failed run"), styles.video),
        sx(h.figcaption, styles.evidence).children("Video of the run, up to where it failed."),
      ),
    result.consoleErrors.length === 0 ? null : sx(h.details, styles.evidence).children(
      sx(h.summary, styles.evidenceSummary).children(`Console errors (${result.consoleErrors.length})`),
      sx(h.ul, styles.evidenceList).children(...result.consoleErrors.map((e, i) => h.li.key(String(i)).children(e))),
    ),
    result.failedRequests.length === 0 ? null : sx(h.details, styles.evidence).children(
      sx(h.summary, styles.evidenceSummary).children(`Failed requests (${result.failedRequests.length})`),
      sx(h.ul, styles.evidenceList).children(
        ...result.failedRequests.map((r, i) => h.li.key(String(i)).children(`${r.outcome} · ${r.method} ${r.url}`)),
      ),
    ),
  )
}
