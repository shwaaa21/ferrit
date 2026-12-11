import { Effect } from "effect"
import type { AutoTestResult } from "../../domain/autotest/AutoTestResult.ts"
import { keepExpectationsMessage } from "../../domain/autotest/expectations.ts"
import { parseAutoTestScript } from "../../domain/autotest/parseAutoTestScript.ts"
import type { ModelError, RunnerError } from "../../domain/errors.ts"
import type { BrowserRunner, RunOptions } from "../autotest/BrowserRunner.ts"
import { runScriptAgent, type AuthoringEvent, type AuthoringLimits, type AuthoringUsage } from "./authorAutoTest.ts"
import { REPAIR_SYSTEM_PROMPT, REPAIR_TOOLS } from "./authoringPrompt.ts"
import type { LanguageModel } from "./LanguageModel.ts"

// "Fix it" (docs/auto-tests.md §6.4) and the triage behind alerts (§6.4a): an
// auto test that used to pass has failed. The agent re-runs the lines before
// the failure, looks at the page, and decides: the script went stale (and here
// is a minimal edit that passed a replay), or the site is broken. An edit may
// never drop or weaken an expectation, so a fix can't hide an outage.

export interface RepairRequest {
  readonly script: string
  /** The line the run failed at, and the runner's explanation. */
  readonly failedLine: number
  readonly error: string
  /** The failure screenshot, when the run has one. */
  readonly screenshot?: Uint8Array
  /** For triage: the failure before this one, when two runs failed in a row. */
  readonly earlierFailure?: { readonly line: number; readonly error: string }
  readonly secretNames: ReadonlyArray<string>
  readonly runOptions?: RunOptions
}

export type RepairVerdict =
  /** The site changed; `script` is an edit that passed a replay from a fresh browser. */
  | "fix"
  /** The site is failing for customers; no edit. */
  | "site_broken"
  /** Neither could be shown: no passing edit, no clear evidence, or a limit was hit. */
  | "unclear"

export interface RepairResult {
  readonly verdict: RepairVerdict
  /** The edited script, when the verdict is `fix`. */
  readonly script?: string
  /** For the team, in plain English. */
  readonly explanation: string
  readonly replay?: AutoTestResult
  readonly model: string
  readonly usage: AuthoringUsage
}

export const DEFAULT_REPAIR_LIMITS: AuthoringLimits = { maxTurns: 25, maxTokens: 800_000, maxSubmissions: 3 }

const normalize = (script: string): string =>
  script.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "").join("\n")

/** The script with line numbers, for the brief. */
const numbered = (script: string): string =>
  script.split(/\r?\n/).map((line, i) => `${String(i + 1).padStart(3, " ")}  ${line}`).join("\n")

export const repairAutoTest = (
  request: RepairRequest,
  emit: (event: AuthoringEvent) => Effect.Effect<void>,
  limits: AuthoringLimits = DEFAULT_REPAIR_LIMITS,
): Effect.Effect<RepairResult, ModelError | RunnerError, LanguageModel | BrowserRunner> =>
  Effect.gen(function*() {
    const parsed = parseAutoTestScript(request.script)
    const actions = parsed.script.steps.flatMap((step) => step.actions)
    const firstGoTo = actions.find((action) => action._tag === "GoTo")
    const startUrl = firstGoTo?._tag === "GoTo" && /^https?:\/\//i.test(firstGoTo.url) ? firstGoTo.url : undefined
    if (startUrl === undefined) {
      return { verdict: "unclear", explanation: "The script doesn't start with a Go to a full address, so there's nothing to check against.", model: "", usage: { turns: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 } } satisfies RepairResult
    }
    const source = request.script.split(/\r?\n/)
    const prelude = actions.filter((action) => action.line < request.failedLine).map((action) => source[action.line - 1] ?? "")
    const failingText = (source[request.failedLine - 1] ?? "").trim()

    const brief = (afterPrelude: string | undefined) =>
      [
        "This auto test used to pass and has just failed.",
        "",
        "The script (line numbers are for reference only, never write them in a script):",
        numbered(request.script),
        "",
        `It failed at line ${request.failedLine}: ${failingText}`,
        `The runner said: ${request.error}`,
        ...(request.earlierFailure === undefined
          ? []
          : [`The run before also failed, at line ${request.earlierFailure.line}: ${request.earlierFailure.error}`]),
        "",
        request.secretNames.length === 0 ? "Team secrets: none." : `Team secrets: ${request.secretNames.map((n) => `{{secret.${n}}}`).join(", ")}.`,
        "",
        afterPrelude === undefined
          ? "The browser is open on a blank page."
          : `I re-ran the lines before line ${request.failedLine} in a live browser:\n${afterPrelude}`,
        ...(request.screenshot === undefined ? [] : ["", "Attached: the screenshot taken when the run failed."]),
        "",
        "Find out whether the site changed or is broken, then call propose_fix or report_site_broken.",
      ].join("\n")

    const result = yield* runScriptAgent({
      system: REPAIR_SYSTEM_PROMPT,
      tools: REPAIR_TOOLS,
      startUrl,
      runOptions: request.runOptions ?? {},
      prelude,
      brief,
      ...(request.screenshot === undefined ? {} : { firstImage: request.screenshot }),
      submitTool: "propose_fix",
      stopTool: "report_site_broken",
      checkSubmission: (script) =>
        normalize(script) === normalize(request.script)
          ? undefined
          : keepExpectationsMessage(request.script, script),
    }, emit, limits)

    const base = { model: result.model, usage: result.usage, ...(result.replay === undefined ? {} : { replay: result.replay }) }
    if (result.outcome === "ready") {
      if (normalize(result.script) === normalize(request.script)) {
        return { ...base, verdict: "unclear", explanation: "The unchanged script passed when replayed, so the failure may have been temporary." }
      }
      return { ...base, verdict: "fix", script: result.script, explanation: result.summary || "The site changed; this edit passed a replay." }
    }
    if (result.outcome === "gave_up" && result.stoppedByAgent === true) {
      return { ...base, verdict: "site_broken", explanation: result.message ?? "The site is failing." }
    }
    return { ...base, verdict: "unclear", explanation: result.message ?? "No fix passed a replay, and the evidence wasn't conclusive." }
  })
