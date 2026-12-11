import { assert, describe, it } from "vitest"
import { Story } from "@effect/ui/testing"
import { Effect, Redacted } from "effect"
import { AiSettingsMessage, AiSettingsNoDeps, RemoveAi, SaveAi } from "./AiSettings.ts"

const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

const providers = [{ id: "anthropic" as const, label: "Anthropic (Claude)", suggestedModel: "claude-opus-5-5" }]
const connected = {
  providers,
  settings: { provider: "anthropic" as const, model: "claude-opus-5-5", keyHint: "••••7890", rating: "recommended" as const, updatedAt: "2026-12-11T10:00:00.000Z" },
}

describe("AiSettings", () => {
  story("suggests a model, needs a key the first time, and sends it once to be tested and saved", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AiSettingsNoDeps, { teamId: "t1" })
      s.loaded("ai", { providers })
      s.send(AiSettingsMessage.SubmittedAi())
      assert.strictEqual(s.model.error, "Paste your API key.")
      s.send(AiSettingsMessage.UpdatedKey({ value: "sk-ant-test-7890" }))
      s.send(AiSettingsMessage.SubmittedAi()).expectExact(SaveAi)
      const args = s.pending[0]?.command.args as { provider: string; model: string; apiKey: Redacted.Redacted<string> }
      assert.strictEqual(args.provider, "anthropic")
      assert.strictEqual(args.model, "claude-opus-5-5")
      assert.strictEqual(Redacted.value(args.apiKey), "sk-ant-test-7890")
      s.resolve(SaveAi, AiSettingsMessage.SucceededSaveAi())
      // The typed key is cleared once saved.
      assert.strictEqual(Redacted.value(s.model.apiKey), "")
      assert.strictEqual(s.model.saved, true)
    }))

  story("keeps the saved key when only the model changes, and shows the provider's error", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AiSettingsNoDeps, { teamId: "t1" })
      s.loaded("ai", connected)
      s.send(AiSettingsMessage.UpdatedModel({ value: "claude-sonnet-5-5" }))
      s.send(AiSettingsMessage.SubmittedAi()).expectExact(SaveAi)
      const args = s.pending[0]?.command.args as { model: string; apiKey: Redacted.Redacted<string> }
      assert.strictEqual(args.model, "claude-sonnet-5-5")
      assert.strictEqual(Redacted.value(args.apiKey), "")
      s.resolve(SaveAi, AiSettingsMessage.FailedSaveAi({ message: "Anthropic doesn't know that model." }))
      assert.strictEqual(s.model.error, "Anthropic doesn't know that model.")
    }))

  story("asks before removing the key", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AiSettingsNoDeps, { teamId: "t1" })
      s.loaded("ai", connected)
      s.send(AiSettingsMessage.ClickedRemove())
      assert.strictEqual(s.model.confirmingRemove, true)
      s.send(AiSettingsMessage.ClickedConfirmRemove()).expectExact(RemoveAi)
      s.resolve(RemoveAi, AiSettingsMessage.SucceededRemoveAi())
      assert.strictEqual(s.model.confirmingRemove, false)
    }))
})
