import { assert, describe, it } from "vitest"
import { Story } from "@effect/ui/testing"
import { Effect } from "effect"
import { CreateJourney, NewJourneyMessage, NewJourneyPageNoDeps, STARTER_SCRIPT } from "./NewJourneyPage.ts"

const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

const options = { enabled: true, browsers: ["chromium", "webkit"] as const, devices: ["desktop", "mobile"] as const, maxConcurrentRuns: 2, secrets: true }

describe("NewJourneyPage", () => {
  story("starts with a working starter script", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewJourneyPageNoDeps, { teamId: "t1", tab: "script" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices] })
      assert.strictEqual(s.model.script, STARTER_SCRIPT)
    }))

  story("asks for a name, and for script problems to be fixed, before saving", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewJourneyPageNoDeps, { teamId: "t1", tab: "script" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices] })
      s.send(NewJourneyMessage.SubmittedJourney())
      assert.strictEqual(s.model.error, "Give the auto test a name (up to 80 characters).")
      s.send(NewJourneyMessage.UpdatedName({ value: "Checkout" }))
      s.send(NewJourneyMessage.UpdatedScript({ value: 'Go to https://shop.example.com\nClik "Pay"' }))
      s.send(NewJourneyMessage.SubmittedJourney())
      assert.strictEqual(s.model.error, "Fix the problems on the Script tab first.")
    }))

  story("saves the journey with its settings, and shows the server's problems if it refuses", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(NewJourneyPageNoDeps, { teamId: "t1", tab: "script" })
      s.loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices] })
      s.send(NewJourneyMessage.UpdatedName({ value: " Checkout " }))
      s.send(NewJourneyMessage.SelectedBrowser({ value: "webkit" }))
      s.send(NewJourneyMessage.SelectedDevice({ value: "mobile" }))
      s.send(NewJourneyMessage.SelectedInterval({ value: 5 }))
      s.send(NewJourneyMessage.SubmittedJourney()).expectExact(CreateJourney)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        teamId: "t1",
        name: "Checkout",
        script: STARTER_SCRIPT,
        intervalMinutes: 5,
        browser: "webkit",
        device: "mobile",
      })
      s.resolve(CreateJourney, NewJourneyMessage.FailedCreateJourney({
        message: "Line 2: something the server disliked",
        issues: [{ line: 2, severity: "error", message: "Line 2: something the server disliked" }],
      }))
      assert.strictEqual(s.model.error, "Line 2: something the server disliked")
      assert.strictEqual(s.model.serverIssues.length, 1)
      s.send(NewJourneyMessage.UpdatedScript({ value: STARTER_SCRIPT + "Reload\n" }))
      assert.strictEqual(s.model.serverIssues.length, 0)
    }))
})
