import { describe, expect, it } from "vitest"
import { Effect, Exit, Layer } from "effect"
import { LanguageModel, type ModelResponse } from "./LanguageModel.ts"
import { authorAutoTest, DEFAULT_AUTHORING_LIMITS, type AuthoringEvent, type AuthoringRequest } from "./authorAutoTest.ts"
import { AUTHORING_SYSTEM_PROMPT, AUTHORING_TOOLS } from "./authoringPrompt.ts"
import { makeFakeLanguageModel, replyText } from "../../../test/test-layers/FakeLanguageModel.ts"
import { failedResult, makeFakeBrowserRunner, passedResult } from "../../../test/test-layers/FakeBrowserRunner.ts"
import { parseAutoTestScript, parseScriptLine } from "../../domain/autotest/parseAutoTestScript.ts"
import { ModelError } from "../../domain/errors.ts"

// The "Describe it" agent (docs/auto-tests.md §6.2) with a scripted model and a
// fake browser: what it sends, what it runs, and when it stops.

const usage = { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 800 }
const calls = (...list: ReadonlyArray<readonly [string, unknown]>): ModelResponse => ({
  content: [
    { type: "provider_data", provider: "anthropic", data: { type: "thinking", thinking: "", signature: "s" } },
    ...list.map(([name, input], i) => ({ type: "tool_call" as const, id: `call-${name}-${i}-${JSON.stringify(input).length}`, name, input })),
  ],
  stop: "tool_calls",
  usage,
})
const runLine = (line: string, note = "Doing the next step") => calls(["run_line", { line, note }])

const SCRIPT = `# Log in
Go to https://shop.example.com
Click "Sign in"
Type "{{secret.SHOP_PASSWORD}}" into "Password"
Expect to see "Welcome back"`

const request: AuthoringRequest = { startUrl: "https://shop.example.com", goal: "Log in with the test account", secretNames: ["SHOP_PASSWORD"] }

const author = (
  replies: ReadonlyArray<ModelResponse>,
  options: {
    readonly fail?: (line: string) => string | undefined
    readonly replay?: Parameters<typeof makeFakeBrowserRunner>[0]
    readonly limits?: Partial<typeof DEFAULT_AUTHORING_LIMITS>
  } = {},
) => {
  const fake = makeFakeLanguageModel(replies)
  const runner = makeFakeBrowserRunner(options.replay ?? ((script) => Effect.succeed(passedResult(script))), {
    perform: (action) => options.fail?.(action._tag),
  })
  const events: Array<AuthoringEvent> = []
  const exit = Effect.runPromiseExit(
    authorAutoTest(request, (event) => Effect.sync(() => events.push(event)), { ...DEFAULT_AUTHORING_LIMITS, ...options.limits }).pipe(
      Effect.provide(Layer.mergeAll(Layer.succeed(LanguageModel, fake.model), runner.layer)),
    ),
  )
  return { exit, events, requests: fake.requests, runner }
}

const happyReplies = [
  runLine("Go to https://shop.example.com", "Opening the shop"),
  runLine('Click "Sign in"'),
  runLine('Type "{{secret.SHOP_PASSWORD}}" into "Password"'),
  runLine('Expect to see "Welcome back"'),
  calls(["submit_script", { script: SCRIPT, summary: "Checks the test account can log in.", assumptions: ["The account exists."] }]),
]

describe("authorAutoTest", () => {
  it("runs lines one at a time, submits, replays from a fresh browser and returns a ready script", async () => {
    const { exit, events, runner } = author(happyReplies)
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({
      outcome: "ready",
      script: SCRIPT,
      summary: "Checks the test account can log in.",
      assumptions: ["The account exists."],
      replay: { status: "passed" },
      model: "fake-model",
      usage: { turns: 5, inputTokens: 5000, outputTokens: 500, cachedInputTokens: 4000 },
    })
    expect(runner.sessions[0]?.performed.map((a) => a._tag)).toEqual(["GoTo", "Click", "Type", "ExpectText"])
    expect(runner.sessions[0]?.options.allowedHosts).toEqual(["shop.example.com"])
    // The live browser was closed before the replay, which ran the parsed script.
    expect(runner.sessions.every((s) => s.closed)).toBe(true)
    expect(runner.calls).toHaveLength(1)
    expect(events.filter((e) => e._tag === "LinePassed").map((e) => e._tag === "LinePassed" && e.line)).toEqual([
      "Go to https://shop.example.com",
      'Click "Sign in"',
      'Type "{{secret.SHOP_PASSWORD}}" into "Password"',
      'Expect to see "Welcome back"',
    ])
    expect(events).toContainEqual({ _tag: "Note", text: "Opening the shop" })
    expect(events).toContainEqual({ _tag: "Checking", attempt: 1 })
  })

  it("sends the fixed prompt and tools every turn, and only ever appends to the conversation", async () => {
    const { exit, requests } = author(happyReplies)
    await exit
    expect(requests.every((r) => r.system === AUTHORING_SYSTEM_PROMPT && r.tools === AUTHORING_TOOLS)).toBe(true)
    expect(requests[0]?.messages[0]?.content[0]).toMatchObject({ type: "text", text: expect.stringContaining("Goal: Log in with the test account") })
    expect(requests[0]?.messages[0]?.content[0]).toMatchObject({ text: expect.stringContaining("{{secret.SHOP_PASSWORD}}") })
    for (let i = 1; i < requests.length; i++) {
      const before = requests[i - 1]?.messages ?? []
      const after = requests[i]?.messages ?? []
      expect(after.slice(0, before.length)).toEqual(before)
    }
    // Reasoning blocks go back exactly as the model sent them.
    expect(requests[1]?.messages[1]?.content[0]).toEqual({ type: "provider_data", provider: "anthropic", data: { type: "thinking", thinking: "", signature: "s" } })
  })

  it("returns each line's result with the page as it is now", async () => {
    const { exit, requests } = author(happyReplies)
    await exit
    const firstResult = requests[1]?.messages[2]?.content[0]
    expect(firstResult).toMatchObject({ type: "tool_result", content: expect.stringContaining("Passed.") })
    expect(firstResult).toMatchObject({ content: expect.stringContaining('link "Sign in"') })
  })

  it("reports a line that doesn't parse without touching the browser", async () => {
    const { exit, events, requests, runner } = author([runLine('Clik "Sign in"'), calls(["give_up", { reason: "x" }])])
    await exit
    expect(events.find((e) => e._tag === "LineFailed")).toBeDefined()
    expect(requests[1]?.messages[2]?.content[0]).toMatchObject({ isError: true, content: expect.stringContaining("Not run") })
    expect(runner.sessions).toHaveLength(0)
  })

  it("feeds a failed browser line back as an error with the runner's explanation", async () => {
    const { exit, requests, events } = author(
      [runLine("Go to https://shop.example.com"), runLine('Click "Log on"'), calls(["give_up", { reason: "x" }])],
      { fail: (tag) => (tag === "Click" ? 'couldn\'t find "Log on" on the page. The closest is "Log in".' : undefined) },
    )
    await exit
    expect(requests[2]?.messages[4]?.content[0]).toMatchObject({ isError: true, content: expect.stringContaining('The closest is "Log in"') })
    expect(events).toContainEqual({ _tag: "LineFailed", line: 'Click "Log on"', error: 'couldn\'t find "Log on" on the page. The closest is "Log in".' })
  })

  it("sends parse problems and failed replays back, resetting the live browser after a replay", async () => {
    const replays = [failedResult(3, 'couldn\'t find "Sign in" on the page.')]
    const { exit, requests, runner } = author(
      [
        runLine("Go to https://shop.example.com"),
        calls(["submit_script", { script: 'Clik "Sign in"', summary: "s", assumptions: [] }]),
        calls(["submit_script", { script: SCRIPT, summary: "s", assumptions: [] }]),
        runLine("Go to https://shop.example.com"),
        calls(["submit_script", { script: SCRIPT, summary: "s", assumptions: [] }]),
      ],
      { replay: (script) => Effect.succeed(replays.shift() ?? passedResult(script)) },
    )
    const result = await exit
    expect(Exit.isSuccess(result) && result.value.outcome).toBe("ready")
    expect(requests[2]?.messages.at(-1)?.content[0]).toMatchObject({ isError: true, content: expect.stringContaining("The script has problems") })
    expect(requests[3]?.messages.at(-1)?.content[0]).toMatchObject({ isError: true, content: expect.stringContaining("The replay failed at line 3") })
    expect(requests[3]?.messages.at(-1)?.content[0]).toMatchObject({ content: expect.stringContaining("reset to a blank page") })
    // A new live browser was opened after the failed replay.
    expect(runner.sessions).toHaveLength(2)
    expect(runner.calls).toHaveLength(2)
  })

  it("stops at the submission limit with the last script and why", async () => {
    const { exit } = author(
      [calls(["submit_script", { script: SCRIPT, summary: "s", assumptions: [] }]), calls(["submit_script", { script: SCRIPT, summary: "s", assumptions: [] }])],
      { replay: () => Effect.succeed(failedResult(3, "nope")), limits: { maxSubmissions: 2 } },
    )
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({ outcome: "limit", script: SCRIPT, message: expect.stringContaining("nope") })
  })

  it("stops at the turn limit with the lines that passed as a draft", async () => {
    const { exit } = author([runLine("Go to https://shop.example.com"), runLine('Click "Sign in"'), runLine('Click "Sign in"')], { limits: { maxTurns: 2 } })
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({
      outcome: "limit",
      script: 'Go to https://shop.example.com\nClick "Sign in"',
      message: expect.stringContaining("2 model turns"),
    })
  })

  it("gives up with the agent's reason", async () => {
    const { exit } = author([runLine("Go to https://shop.example.com"), calls(["give_up", { reason: "The shop has no login page." }])])
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({ outcome: "gave_up", message: "The shop has no login page.", script: "Go to https://shop.example.com" })
  })

  it("nudges a model that stops talking, then gives up", async () => {
    const { exit, requests } = author([replyText("I think I'm done."), replyText("Done."), replyText("Really done.")])
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({ outcome: "gave_up", message: expect.stringContaining("stopped without finishing") })
    expect(requests[1]?.messages.at(-1)?.content[0]).toMatchObject({ type: "text", text: expect.stringContaining("submit_script") })
  })

  it("doesn't run tool calls from a cut-off or refused reply", async () => {
    const cut: ModelResponse = { ...runLine('Click "Sign in"'), stop: "length" }
    const { exit, runner, requests } = author([runLine("Go to https://shop.example.com"), cut, calls(["give_up", { reason: "x" }])])
    await exit
    expect(runner.sessions[0]?.performed).toHaveLength(1)
    expect(requests[2]?.messages.at(-1)?.content[0]).toMatchObject({ isError: true, content: expect.stringContaining("cut off") })

    const refused: ModelResponse = { ...runLine('Click "Sign in"'), stop: "refused" }
    const { exit: refusedExit } = author([refused])
    const result = await refusedExit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({ outcome: "gave_up", message: expect.stringContaining("declined") })
  })

  it("fails with the model's error, closing the browser", async () => {
    const fake = makeFakeLanguageModel([runLine("Go to https://shop.example.com")])
    const failing = { ...fake.model, respond: (r: Parameters<typeof fake.model.respond>[0]) => fake.requests.length === 0 ? fake.model.respond(r) : Effect.fail(new ModelError({ kind: "Auth", provider: "anthropic", message: "bad key", retryable: false })) }
    const runner = makeFakeBrowserRunner((script) => Effect.succeed(passedResult(script)))
    const exit = await Effect.runPromiseExit(
      authorAutoTest(request, () => Effect.void).pipe(Effect.provide(Layer.mergeAll(Layer.succeed(LanguageModel, failing), runner.layer))),
    )
    expect(Exit.isFailure(exit)).toBe(true)
    expect(runner.sessions.every((s) => s.closed)).toBe(true)
  })
})

describe("the authoring prompt", () => {
  it("only shows example lines the parser accepts", () => {
    const examples = AUTHORING_SYSTEM_PROMPT.split("The script language")[1] ?? ""
    const lines = examples
      .split("\n")
      .slice(1)
      .flatMap((row) => row.split(/\s{2,}/)[0]?.split(" · ") ?? [])
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#") && !line.startsWith("Target kinds") && !line.startsWith("Values"))
    expect(lines.length).toBeGreaterThan(20)
    const context = { line: 2, remembered: new Set(["order"]), hasBase: true }
    const rejected = lines.filter((line) => !parseScriptLine(line, context).ok)
    expect(rejected).toEqual([])
    expect(parseAutoTestScript(SCRIPT).issues).toEqual([])
  })
})
