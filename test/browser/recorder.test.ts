import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Effect, ManagedRuntime, Option, Redacted } from "effect"
import { BrowserRunner, type RecordedStep, type RecorderInput } from "../../src/application/autotest/BrowserRunner.ts"
import { PlaywrightBrowserRunner } from "../../src/adapters/browser/PlaywrightBrowserRunner.ts"
import { parseAutoTestScript } from "../../src/domain/autotest/parseAutoTestScript.ts"
import { hasErrors } from "../../src/domain/autotest/AutoTestScript.ts"
import { startFixtureSite, type FixtureSite } from "./fixtureSite.ts"

// The recorder (docs/auto-tests.md §6.3) in real Chromium: clicks and typing
// become lines by accessible name, and the lines replay.

let site: FixtureSite
const runtime = ManagedRuntime.make(PlaywrightBrowserRunner.layer({ now: () => new Date("2026-12-10T10:00:00Z"), random: () => 0.5 }))

beforeAll(async () => {
  site = await startFixtureSite()
})
afterAll(async () => {
  await runtime.dispose()
  await site.close()
})

describe("Recorder (Playwright)", { timeout: 60_000 }, () => {
  it("records clicks, typing, checkboxes and dropdowns by name, and the lines replay", async () => {
    const steps = await runtime.runPromise(Effect.scoped(Effect.gen(function*() {
      const recorder = yield* (yield* BrowserRunner).openRecorder({ allowedHosts: ["127.0.0.1"], device: "laptop", actionTimeoutMs: 2_000, blockPrivateNetwork: false })
      const inputs: ReadonlyArray<RecorderInput> = [
        { _tag: "GoTo", url: `${site.url}/recorder` },
        { _tag: "Click", x: 200, y: 120 }, // Add to basket
        { _tag: "Click", x: 200, y: 270 }, // the second "Read more"
        { _tag: "Click", x: 200, y: 340 }, // into Email: focus only
        { _tag: "Type", text: "me@example.com" },
        { _tag: "Click", x: 200, y: 400 }, // into Password
        { _tag: "Type", text: "correct horse" },
        { _tag: "Click", x: 110, y: 460 }, // Remember me
        { _tag: "Click", x: 200, y: 520 }, // the Size dropdown
        { _tag: "Select", option: "UK 9" },
        { _tag: "Click", x: 415, y: 115 }, // an unnamed control
        { _tag: "Press", key: "Escape" },
      ]
      const out: Array<RecordedStep> = []
      for (const input of inputs) out.push(yield* recorder.record(input))
      const frame = yield* recorder.frame()
      return { out, frame }
    })))
    const { out, frame } = steps
    expect(out.map((s) => s.status)).toEqual(["passed", "passed", "passed", "ignored", "passed", "ignored", "passed", "passed", "ignored", "passed", "passed", "passed"])
    const lines = out.flatMap((s) => (s.line === undefined ? [] : [s.line]))
    expect(lines).toEqual([
      `Go to ${site.url}/recorder`,
      'Click the button "Add to basket"',
      'Click the second link "Read more"',
      'Type "me@example.com" into the field "Email"',
      'Type "{{secret.PASSWORD}}" into the field "Password"',
      'Check the checkbox "Remember me"',
      'Select "UK 9" from the field "Size"',
      'Click css "#close-x"',
      "Press Escape",
    ])
    expect(out[6]?.secret).toEqual({ name: "PASSWORD" })
    expect(out[8]?.selectOptions).toEqual(["UK 8", "UK 9"])
    expect(Option.isSome(frame)).toBe(true)

    // What was recorded runs as a script.
    const parsed = parseAutoTestScript(lines.join("\n"))
    expect(hasErrors(parsed)).toBe(false)
    const replay = await runtime.runPromise(Effect.gen(function*() {
      return yield* (yield* BrowserRunner).run(parsed.script, {
        actionTimeoutMs: 2_000,
        blockPrivateNetwork: false,
        secrets: new Map([["PASSWORD", Redacted.make("correct horse")]]),
      })
    }))
    expect(replay.status).toBe("passed")
  })
})
