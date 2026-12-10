import * as stylex from "@stylexjs/stylex"
import type { Html } from "@effect/ui/html"
import { parseAutoTestScript } from "../../../domain/autotest/parseAutoTestScript.ts"
import type { ScriptIssue } from "../../../domain/autotest/AutoTestScript.ts"
import type { ApiIssue } from "../../api/client.ts"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"
import { fieldStyles } from "../fieldStyles.ts"

// The auto test script editor: a plain textarea, checked on every keystroke with
// the same parser the server uses, so problems show (with their line numbers
// and suggestions) before saving. docs/auto-tests.md §2.3.

const styles = stylex.create({
  wrap: { display: "flex", flexDirection: "column", gap: 8 },
  textarea: {
    minHeight: 280,
    resize: "vertical",
    paddingTop: 10,
    paddingBottom: 10,
    lineHeight: 1.55,
    fontSize: "0.8125rem",
    tabSize: 2,
    whiteSpace: "pre",
    overflowWrap: "normal",
    overflowX: "auto",
  },
  status: { display: "flex", alignItems: "center", gap: 8, fontSize: "0.8125rem", color: tokens.fgMuted },
  ok: { color: tokens.successText, fontWeight: 600 },
  bad: { color: tokens.dangerText, fontWeight: 600 },
  issues: { margin: 0, paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 },
  issue: { display: "flex", gap: 8, fontSize: "0.8125rem", color: tokens.fg },
  lineChip: {
    flexShrink: 0,
    minWidth: 52,
    textAlign: "center",
    borderRadius: 999,
    paddingLeft: 6,
    paddingRight: 6,
    fontFamily: tokens.fontMono,
    fontSize: "0.75rem",
    backgroundColor: tokens.bgSubtle,
    color: tokens.fgMuted,
  },
  error: { color: tokens.dangerText },
  warning: { color: tokens.warningText },
  help: { fontSize: "0.8125rem", color: tokens.fgMuted },
  helpSummary: { cursor: "pointer", color: tokens.fg },
  helpList: { margin: 0, marginTop: 8, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 },
  code: { fontFamily: tokens.fontMono, fontSize: "0.75rem", color: tokens.fg },
})

/** Removes a parser message's own "Line N: " prefix; the line is shown in its chip. */
const withoutLinePrefix = (message: string): string => message.replace(/^Line \d+:\s*/, "")

const EXAMPLES: ReadonlyArray<readonly [string, string]> = [
  ["# Log in", "starts a named step"],
  ["Go to https://shop.example.com", "or a path like /basket after the first URL"],
  ['Click "Sign in"', "by what's on screen; also the link \"…\", the second button \"…\""],
  ['Type "{{secret.SHOP_PASSWORD}}" into "Password"', "secrets are set in Settings"],
  ['Select "UK 9" from "Size"', ""],
  ["Press Enter", ""],
  ['Wait for "Results" to appear', "or Wait 2 seconds"],
  ['Expect to see "Welcome back"', "also Expect \"Basket\" to contain \"1\", Expect the URL to contain \"/account\""],
  ["Accept cookies", "or Reject cookies"],
  ['Take a screenshot called "basket"', ""],
  ['Click "Add" using css "[data-test=add]"', "pin a step to a selector when you need precision"],
]

export interface ScriptEditorOptions<M> {
  readonly name: string
  readonly value: string
  readonly onInput: (value: string) => M
  /** Problems the server reported on save, shown when the local check finds none. */
  readonly serverIssues?: ReadonlyArray<ApiIssue> | undefined
}

/** Issues for the current text, from the local parser. */
export const scriptIssues = (value: string): ReadonlyArray<ScriptIssue> => parseAutoTestScript(value).issues

export const ScriptEditor = <M>(h: Html.H<M>, options: ScriptEditorOptions<M>) => {
  const parsed = parseAutoTestScript(options.value)
  const local = parsed.issues
  const issues: ReadonlyArray<{ readonly line: number; readonly severity: string; readonly message: string }> =
    local.length > 0 ? local : options.serverIssues ?? []
  const errors = issues.filter((issue) => issue.severity === "error").length
  const steps = parsed.script.steps.length
  const actions = parsed.script.steps.reduce((total, step) => total + step.actions.length, 0)

  return sx(h.div, styles.wrap).children(
    sx(
      h.textarea
        .attr("name", options.name)
        .attr("aria-label", "Auto test script")
        .attr("spellcheck", "false")
        .attr("autocapitalize", "off")
        .attr("autocomplete", "off")
        .value(options.value)
        .on("input", (payload) => options.onInput(payload.value)),
      fieldStyles.input,
      fieldStyles.inputMono,
      styles.textarea,
    ),
    sx(h.div.attr("aria-live", "polite"), styles.status).children(
      errors === 0
        ? sx(h.span, styles.ok).children("✓ Script looks good")
        : sx(h.span, styles.bad).children(`${errors} ${errors === 1 ? "problem" : "problems"} to fix`),
      h.span.children(`${steps} ${steps === 1 ? "step" : "steps"} · ${actions} ${actions === 1 ? "action" : "actions"}`),
    ),
    issues.length === 0 ? null : sx(h.ul.attr("aria-label", "Script problems"), styles.issues).children(
      ...issues.map((issue, index) =>
        sx(h.li.key(`${issue.line}-${index}`), styles.issue).children(
          sx(h.span, styles.lineChip).children(`line ${issue.line}`),
          sx(h.span, issue.severity === "error" ? styles.error : styles.warning).children(withoutLinePrefix(issue.message)),
        )
      ),
    ),
    sx(h.details, styles.help).children(
      sx(h.summary, styles.helpSummary).children("Script reference"),
      sx(h.ul, styles.helpList).children(
        ...EXAMPLES.map(([line, note]) =>
          h.li.key(line).children(sx(h.code, styles.code).children(line), note === "" ? null : ` — ${note}`)
        ),
      ),
    ),
  )
}
