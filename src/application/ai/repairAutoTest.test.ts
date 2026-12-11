import { describe, expect, it } from "vitest"
import { Effect, Exit, Layer } from "effect"
import { LanguageModel, type ModelResponse } from "./LanguageModel.ts"
import { repairAutoTest, type RepairRequest } from "./repairAutoTest.ts"
import { REPAIR_SYSTEM_PROMPT, REPAIR_TOOLS } from "./authoringPrompt.ts"
import { makeFakeLanguageModel } from "../../../test/test-layers/FakeLanguageModel.ts"
import { failedResult, makeFakeBrowserRunner, passedResult } from "../../../test/test-layers/FakeBrowserRunner.ts"

// "Fix it": reproduce the failure, then a minimal edit that keeps every
// expectation and passes a replay, or a report that the site is broken.

const usage = { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 0 }
const call = (name: string, input: unknown, id = `c-${name}-${Math.random()}`): ModelResponse => ({ content: [{ type: "tool_call", id, name, input }], stop: "tool_calls", usage })

const SCRIPT = `# Buy
Go to https://shop.example.com
Click "Running shoe"
Click the button "Add to bag"
Expect to see "Added to basket"`

const FIXED = SCRIPT.replace('"Add to bag"', '"Add to basket"')

const request: RepairRequest = {
  script: SCRIPT,
  failedLine: 4,
  error: 'couldn\'t find the button "Add to bag" on the page. The closest is "Add to basket".',
  screenshot: new Uint8Array([137, 80, 78, 71]),
  secretNames: [],
}

const repair = (replies: ReadonlyArray<ModelResponse>, replay: Parameters<typeof makeFakeBrowserRunner>[0] = (script) => Effect.succeed(passedResult(script))) => {
  const fake = makeFakeLanguageModel(replies)
  const runner = makeFakeBrowserRunner(replay)
  const exit = Effect.runPromiseExit(
    repairAutoTest(request, () => Effect.void).pipe(Effect.provide(Layer.mergeAll(Layer.succeed(LanguageModel, fake.model), runner.layer))),
  )
  return { exit, requests: fake.requests, runner }
}

describe("repairAutoTest", () => {
  it("re-runs the lines before the failure, then briefs the model with the failure and its screenshot", async () => {
    const { exit, requests, runner } = repair([call("propose_fix", { script: FIXED, explanation: "The button Add to bag is now Add to basket." })])
    await exit
    expect(runner.sessions[0]?.performed.map((a) => a._tag)).toEqual(["GoTo", "Click"])
    expect(requests[0]?.system).toBe(REPAIR_SYSTEM_PROMPT)
    expect(requests[0]?.tools).toBe(REPAIR_TOOLS)
    const [text, image] = requests[0]?.messages[0]?.content ?? []
    expect(text).toMatchObject({ type: "text", text: expect.stringContaining('It failed at line 4: Click the button "Add to bag"') })
    expect(text).toMatchObject({ text: expect.stringContaining("✓ Go to https://shop.example.com") })
    expect(text).toMatchObject({ text: expect.stringContaining('The closest is "Add to basket"') })
    expect(image).toMatchObject({ type: "image", mediaType: "image/png" })
  })

  it("returns a fix that passed a replay", async () => {
    const { exit, runner } = repair([call("propose_fix", { script: FIXED, explanation: "The button Add to bag is now Add to basket." })])
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({
      verdict: "fix",
      script: FIXED,
      explanation: "The button Add to bag is now Add to basket.",
      replay: { status: "passed" },
    })
    expect(runner.calls).toHaveLength(1)
  })

  it("refuses an edit that drops or weakens an expectation, without replaying it", async () => {
    const weakened = FIXED.replace('Expect to see "Added to basket"', 'Expect to see "Added"')
    const { exit, requests, runner } = repair([
      call("propose_fix", { script: weakened, explanation: "x" }),
      call("propose_fix", { script: FIXED, explanation: "Renamed button." }),
    ])
    const result = await exit
    expect(requests[1]?.messages.at(-1)?.content[0]).toMatchObject({ isError: true, content: expect.stringContaining('Put back, unchanged: Expect to see "Added to basket"') })
    expect(runner.calls).toHaveLength(1)
    expect(Exit.isSuccess(result) && result.value.verdict).toBe("fix")
  })

  it("reports a broken site", async () => {
    const { exit } = repair([call("report_site_broken", { reason: "The product page returns 500 Internal Server Error." })])
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({ verdict: "site_broken", explanation: "The product page returns 500 Internal Server Error." })
  })

  it("calls it unclear when no fix passes", async () => {
    const { exit } = repair(
      [call("propose_fix", { script: FIXED, explanation: "x" }), call("propose_fix", { script: FIXED, explanation: "x" }), call("propose_fix", { script: FIXED, explanation: "x" })],
      () => Effect.succeed(failedResult(4, "still missing")),
    )
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({ verdict: "unclear", explanation: expect.stringContaining("still missing") })
  })

  it("calls it unclear, not a fix, when the unchanged script passes", async () => {
    const { exit } = repair([call("propose_fix", { script: SCRIPT, explanation: "It works now." })])
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toMatchObject({ verdict: "unclear", explanation: expect.stringContaining("may have been temporary") })
  })
})
