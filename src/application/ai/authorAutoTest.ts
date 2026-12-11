import { Effect, Exit, Option, Scope } from "effect"
import type { AutoTestResult } from "../../domain/autotest/AutoTestResult.ts"
import { firstFailure } from "../../domain/autotest/AutoTestResult.ts"
import { hasErrors } from "../../domain/autotest/AutoTestScript.ts"
import { parseAutoTestScript, parseScriptLine } from "../../domain/autotest/parseAutoTestScript.ts"
import type { ModelError, RunnerError } from "../../domain/errors.ts"
import { BrowserRunner, type BrowserSession, type PageLook, type RunOptions } from "../autotest/BrowserRunner.ts"
import { AUTHORING_SYSTEM_PROMPT, AUTHORING_TOOLS } from "./authoringPrompt.ts"
import { LanguageModel, type ModelMessage, type ModelPart, type ModelTool, type ModelUsage } from "./LanguageModel.ts"

// The script agent behind "Describe it" (docs/auto-tests.md §6.2) and "Fix it"
// (§6.4), ADR-019: a model works through a site with Ferrit's own runner, one
// script line at a time, and submits a script that is parsed and replayed from
// a fresh browser before a person sees it. Provider-neutral: it depends only on
// the LanguageModel port. `AgentSpec` says what the agent is for: its prompt,
// tools, brief, and any extra rule a submitted script must meet.
//
// The conversation is only ever appended to (never edited), which keeps the
// provider's prompt cache warm and its reasoning blocks valid.

export interface AuthoringRequest {
  readonly startUrl: string
  readonly goal: string
  readonly hints?: string
  /** Names of the team's secrets the agent may use as {{secret.NAME}}. Never values. */
  readonly secretNames: ReadonlyArray<string>
  /** How to run the browser: device, engine, secrets, headers, private-network blocking. */
  readonly runOptions?: RunOptions
}

export interface AuthoringLimits {
  /** Model replies. Default 40. */
  readonly maxTurns: number
  /** Input plus output tokens over the whole run. Default 1.5 million. */
  readonly maxTokens: number
  /** Scripts submitted. Default 3. */
  readonly maxSubmissions: number
}

export const DEFAULT_AUTHORING_LIMITS: AuthoringLimits = { maxTurns: 40, maxTokens: 1_500_000, maxSubmissions: 3 }

export interface AuthoringUsage extends ModelUsage {
  readonly turns: number
}

/** What the person watching sees, in order. */
export type AuthoringEvent =
  | { readonly _tag: "Note"; readonly text: string }
  | { readonly _tag: "LinePassed"; readonly line: string; readonly notes: ReadonlyArray<string> }
  | { readonly _tag: "LineFailed"; readonly line: string; readonly error: string }
  | { readonly _tag: "Looked"; readonly url: string; readonly title: string }
  | { readonly _tag: "Checking"; readonly attempt: number }
  | { readonly _tag: "CheckFailed"; readonly message: string }
  | { readonly _tag: "Usage"; readonly usage: AuthoringUsage }

export type AuthoringOutcome =
  /** The script parsed and its replay passed. */
  | "ready"
  /** The agent said the goal can't be done, or the model refused. */
  | "gave_up"
  /** Turn, token or submission limit reached. The draft is what passed so far. */
  | "limit"

export interface AuthoringResult {
  readonly outcome: AuthoringOutcome
  /** The submitted script, or the lines that passed so far. */
  readonly script: string
  readonly summary?: string
  readonly assumptions: ReadonlyArray<string>
  /** Why it isn't ready, in plain English. */
  readonly message?: string
  /** The last replay, when a script was submitted. */
  readonly replay?: AutoTestResult
  /** The agent ended the work itself with its stop tool (`give_up`, `report_site_broken`), rather than a limit or refusal. */
  readonly stoppedByAgent?: boolean
  readonly model: string
  readonly usage: AuthoringUsage
}

/** The longest reply the model may write per turn. Thinking counts towards it. */
const MAX_OUTPUT_TOKENS = 16_000

const pageText = (page: PageLook): string => `URL: ${page.url}\nTitle: ${page.title || "(none)"}\n\n${page.snapshot}`

const firstMessage = (request: AuthoringRequest): string =>
  [
    `Start URL: ${request.startUrl}`,
    `Goal: ${request.goal.trim()}`,
    ...(request.hints === undefined || request.hints.trim() === "" ? [] : [`Hints: ${request.hints.trim()}`]),
    request.secretNames.length === 0
      ? "Team secrets: none."
      : `Team secrets you can use: ${request.secretNames.map((name) => `{{secret.${name}}}`).join(", ")}.`,
    "The browser is open on a blank page. Begin with run_line.",
  ].join("\n")

const str = (input: unknown, key: string): string | undefined => {
  if (typeof input !== "object" || input === null) return undefined
  const value = (input as Record<string, unknown>)[key]
  return typeof value === "string" ? value : undefined
}

const toBase64 = (bytes: Uint8Array): string => {
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** Plain lines for a draft: what passed so far. */
const draftOf = (lines: ReadonlyArray<string>): string => lines.join("\n")

/** What a script agent is for. Keep `system` and `tools` fixed per kind of job: providers cache them. */
export interface AgentSpec {
  readonly system: string
  readonly tools: ReadonlyArray<ModelTool>
  /** The auto test's site: Go to may only visit this host and its subdomains. */
  readonly startUrl: string
  readonly runOptions: RunOptions
  /** Lines run before the first turn, to bring the browser to a point (Fix it). Their outcome is in `brief`'s argument. */
  readonly prelude?: ReadonlyArray<string>
  /** The first message, given a report of the prelude and the page after it, when there was a prelude. */
  readonly brief: (afterPrelude: string | undefined) => string
  /** An image for the first message, e.g. the failure screenshot. Sent only to models with vision. */
  readonly firstImage?: Uint8Array
  /** The tool that hands back a script (`submit_script`, `propose_fix`). Its input has `script` and `summary` or `explanation`. */
  readonly submitTool: string
  /** The tool that ends without a script (`give_up`, `report_site_broken`). Its input has `reason`. */
  readonly stopTool: string
  /** An extra rule a submitted script must meet; a message rejects it. Runs after parsing, before the replay. */
  readonly checkSubmission?: (script: string) => string | undefined
}

export const authorAutoTest = (
  request: AuthoringRequest,
  emit: (event: AuthoringEvent) => Effect.Effect<void>,
  limits: AuthoringLimits = DEFAULT_AUTHORING_LIMITS,
): Effect.Effect<AuthoringResult, ModelError | RunnerError, LanguageModel | BrowserRunner> =>
  runScriptAgent({
    system: AUTHORING_SYSTEM_PROMPT,
    tools: AUTHORING_TOOLS,
    startUrl: request.startUrl,
    runOptions: request.runOptions ?? {},
    brief: () => firstMessage(request),
    submitTool: "submit_script",
    stopTool: "give_up",
  }, emit, limits)

export const runScriptAgent = (
  spec: AgentSpec,
  emit: (event: AuthoringEvent) => Effect.Effect<void>,
  limits: AuthoringLimits = DEFAULT_AUTHORING_LIMITS,
): Effect.Effect<AuthoringResult, ModelError | RunnerError, LanguageModel | BrowserRunner> =>
  Effect.gen(function*() {
    const model = yield* LanguageModel
    const runner = yield* BrowserRunner
    const host = new URL(spec.startUrl).hostname
    const runOptions: RunOptions = spec.runOptions

    // The live browser. Closed before each replay (a replay needs its own
    // slot and a fresh browser) and reopened if the agent carries on.
    let session: { readonly scope: Scope.Closeable; readonly browser: BrowserSession } | undefined
    const closeSession = Effect.gen(function*() {
      if (session === undefined) return
      const { scope } = session
      session = undefined
      yield* Scope.close(scope, Exit.void)
    })
    const ensureSession = Effect.gen(function*() {
      if (session !== undefined) return session.browser
      const scope = yield* Scope.make()
      const browser = yield* runner.openSession({ ...runOptions, allowedHosts: [host] }).pipe(
        Scope.provide(scope),
        Effect.onError(() => Scope.close(scope, Exit.void)),
      )
      session = { scope, browser }
      return browser
    })

    // What the lines run so far have set up, for checking the next line.
    let context = { line: 1, remembered: new Set<string>(), hasBase: false }
    const passed: Array<string> = []
    let usage: AuthoringUsage = { turns: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 }
    let submissions = 0
    let nudges = 0
    let lastReplay: AutoTestResult | undefined
    let lastSubmitted: { readonly script: string; readonly summary: string; readonly assumptions: ReadonlyArray<string> } | undefined
    const messages: Array<ModelMessage> = []

    const finish = (outcome: AuthoringOutcome, extra: Partial<AuthoringResult> = {}): AuthoringResult => ({
      outcome,
      script: lastSubmitted?.script ?? draftOf(passed),
      ...(lastSubmitted === undefined ? {} : { summary: lastSubmitted.summary }),
      assumptions: lastSubmitted?.assumptions ?? [],
      ...(lastReplay === undefined ? {} : { replay: lastReplay }),
      model: model.info.model,
      usage,
      ...extra,
    })

    /** Runs one line in the live browser; the result text for the model. */
    const runLine = (line: string) =>
      Effect.gen(function*(): Effect.fn.Return<{ readonly content: string; readonly isError?: boolean }, RunnerError> {
        const parsed = parseScriptLine(line, context)
        if (!parsed.ok) {
          yield* emit({ _tag: "LineFailed", line, error: parsed.message })
          return { content: `Not run: ${parsed.message}`, isError: true }
        }
        const browser = yield* ensureSession
        const result = yield* browser.perform(parsed.action)
        const page = yield* browser.look()
        if (result.status === "passed") {
          passed.push(line.trim())
          const action = parsed.action
          context = {
            line: context.line + 1,
            remembered: action._tag === "Remember" ? new Set([...context.remembered, action.name]) : context.remembered,
            hasBase: context.hasBase || (action._tag === "GoTo" && !action.url.startsWith("/")),
          }
          yield* emit({ _tag: "LinePassed", line: line.trim(), notes: result.notes })
          const notes = result.notes.length === 0 ? "" : `\nNotes: ${result.notes.join(" ")}`
          return { content: `Passed.${notes}\n\nThe page now:\n${pageText(page)}` }
        }
        const error = result.error ?? "it failed."
        yield* emit({ _tag: "LineFailed", line: line.trim(), error })
        return { content: `Failed: ${error}\n\nThe page now:\n${pageText(page)}`, isError: true }
      })

    /** One tool call → its result text, plus images to show, or a final result. */
    const handle = (name: string, input: unknown) =>
      Effect.gen(function*(): Effect.fn.Return<
        { readonly content: string; readonly isError?: boolean; readonly images?: ReadonlyArray<ModelPart>; readonly done?: AuthoringResult },
        RunnerError
      > {
        switch (name === spec.submitTool ? "<submit>" : name === spec.stopTool ? "<stop>" : name) {
          case "run_line": {
            const line = str(input, "line")
            if (line === undefined) return { content: 'run_line needs "line": one script line.', isError: true }
            const note = str(input, "note")
            if (note !== undefined && note.trim() !== "") yield* emit({ _tag: "Note", text: note.trim().slice(0, 200) })
            return yield* runLine(line)
          }
          case "look": {
            const browser = yield* ensureSession
            const page = yield* browser.look()
            yield* emit({ _tag: "Looked", url: page.url, title: page.title })
            const wantsShot = typeof input === "object" && input !== null && (input as Record<string, unknown>)["screenshot"] === true
            const shot = wantsShot && model.info.vision ? yield* browser.screenshot() : Option.none()
            return {
              content: pageText(page),
              ...(Option.isSome(shot) ? { images: [{ type: "image" as const, mediaType: "image/png" as const, base64: toBase64(shot.value) }] } : {}),
            }
          }
          case "<submit>": {
            const script = str(input, "script")
            const summary = str(input, "summary") ?? str(input, "explanation") ?? ""
            const rawAssumptions = typeof input === "object" && input !== null ? (input as Record<string, unknown>)["assumptions"] : undefined
            const assumptions = Array.isArray(rawAssumptions) ? rawAssumptions.filter((a): a is string => typeof a === "string") : []
            if (script === undefined || script.trim() === "") return { content: `${spec.submitTool} needs "script": the whole script.`, isError: true }
            submissions++
            lastSubmitted = { script: script.trim(), summary: summary.trim(), assumptions }
            yield* emit({ _tag: "Checking", attempt: submissions })
            const parsed = parseAutoTestScript(script)
            if (hasErrors(parsed)) {
              const issues = parsed.issues.filter((i) => i.severity === "error").map((i) => i.message).join("\n")
              yield* emit({ _tag: "CheckFailed", message: issues })
              if (submissions >= limits.maxSubmissions) {
                return { content: issues, isError: true, done: finish("limit", { message: `The script still had problems after ${submissions} tries:\n${issues}` }) }
              }
              return { content: `The script has problems; fix them and submit again:\n${issues}`, isError: true }
            }
            const broken = spec.checkSubmission?.(script)
            if (broken !== undefined) {
              yield* emit({ _tag: "CheckFailed", message: broken })
              if (submissions >= limits.maxSubmissions) return { content: broken, isError: true, done: finish("limit", { message: broken }) }
              return { content: `Not accepted: ${broken}`, isError: true }
            }
            // A replay needs a fresh browser, and its own runner slot.
            yield* closeSession
            const replay = yield* runner.run(parsed.script, runOptions)
            lastReplay = replay
            if (replay.status === "passed") return { content: "The replay passed.", done: finish("ready") }
            const failure = firstFailure(replay)
            const message = `The replay failed at line ${replay.failedLine ?? "?"}${failure === undefined ? "" : ` (${failure.description})`}: ${failure?.error ?? "unknown error"}`
            yield* emit({ _tag: "CheckFailed", message })
            if (submissions >= limits.maxSubmissions) return { content: message, isError: true, done: finish("limit", { message }) }
            context = { line: 1, remembered: new Set(), hasBase: false }
            return {
              content: `${message}\nThe live browser was reset to a blank page: start again with Go to if you need it. A step that passes live but fails on replay usually needs a "Wait for … to appear" or an expectation before it.`,
              isError: true,
            }
          }
          case "<stop>": {
            const reason = str(input, "reason")?.trim() || "The agent couldn't complete the goal."
            return { content: "Understood.", done: finish("gave_up", { message: reason, script: lastSubmitted?.script ?? draftOf(passed), stoppedByAgent: true }) }
          }
          default:
            return { content: `There's no tool called ${name}. Use ${spec.tools.map((t) => t.name).join(", ")}.`, isError: true }
        }
      })

    const loop = Effect.gen(function*(): Effect.fn.Return<AuthoringResult, ModelError | RunnerError> {
      // Bring the browser to the starting point, then brief the model.
      let afterPrelude: string | undefined
      if (spec.prelude !== undefined && spec.prelude.length > 0) {
        const report: Array<string> = []
        for (const line of spec.prelude) {
          const outcome = yield* runLine(line)
          if (outcome.isError === true) {
            report.push(`Line "${line.trim()}" failed before reaching the failing line. ${outcome.content}`)
            break
          }
          report.push(`✓ ${line.trim()}`)
        }
        const page = yield* (yield* ensureSession).look()
        afterPrelude = `${report.join("\n")}\n\nThe page now:\n${pageText(page)}`
      }
      const image = spec.firstImage !== undefined && model.info.vision
        ? [{ type: "image" as const, mediaType: "image/png" as const, base64: toBase64(spec.firstImage) }]
        : []
      messages.push({ role: "user", content: [{ type: "text", text: spec.brief(afterPrelude) }, ...image] })

      for (;;) {
        if (usage.turns >= limits.maxTurns) {
          return finish("limit", { message: `Stopped after ${usage.turns} model turns without a passing script.` })
        }
        if (usage.inputTokens + usage.outputTokens >= limits.maxTokens) {
          return finish("limit", { message: `Stopped at the token limit (${limits.maxTokens.toLocaleString("en-GB")}).` })
        }
        const reply = yield* model.respond({
          system: spec.system,
          // A snapshot: the conversation grows after this call.
          messages: [...messages],
          tools: spec.tools,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          effort: "medium",
        })
        usage = {
          turns: usage.turns + 1,
          inputTokens: usage.inputTokens + reply.usage.inputTokens,
          outputTokens: usage.outputTokens + reply.usage.outputTokens,
          cachedInputTokens: usage.cachedInputTokens + reply.usage.cachedInputTokens,
        }
        yield* emit({ _tag: "Usage", usage })
        messages.push({ role: "assistant", content: reply.content })

        for (const part of reply.content) {
          if (part.type === "text" && part.text.trim() !== "") yield* emit({ _tag: "Note", text: part.text.trim().slice(0, 500) })
        }
        if (reply.stop === "refused") {
          return finish("gave_up", { message: "The AI model declined to continue with this request." })
        }
        const calls = reply.content.filter((part) => part.type === "tool_call")
        if (calls.length === 0) {
          if (nudges >= 2) return finish("gave_up", { message: "The AI stopped without finishing." })
          nudges++
          messages.push({ role: "user", content: [{ type: "text", text: `Carry on with run_line, then call ${spec.submitTool} when you're done, or ${spec.stopTool} if it can't be done.` }] })
          continue
        }
        if (reply.stop === "length") {
          // A cut-off reply may hold a half-written tool call: run none of them.
          messages.push({
            role: "user",
            content: calls.map((call) => ({ type: "tool_result" as const, callId: call.id, content: "Not run: your reply was cut off. Send one shorter tool call.", isError: true })),
          })
          continue
        }

        const results: Array<ModelPart> = []
        const images: Array<ModelPart> = []
        let done: AuthoringResult | undefined
        for (const call of calls) {
          if (done !== undefined) {
            results.push({ type: "tool_result", callId: call.id, content: "Not run: the work already finished.", isError: true })
            continue
          }
          const outcome = yield* handle(call.name, call.input)
          results.push({ type: "tool_result", callId: call.id, content: outcome.content, ...(outcome.isError === true ? { isError: true } : {}) })
          if (outcome.images !== undefined) images.push(...outcome.images)
          done = outcome.done
        }
        messages.push({ role: "user", content: [...results, ...images] })
        if (done !== undefined) return done
      }
    })

    return yield* loop.pipe(Effect.ensuring(closeSession))
  })
