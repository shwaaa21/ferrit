import { describe, expect, it } from "vitest"
import { DateTime, Effect, Exit, Layer, Redacted } from "effect"
import { TeamMember } from "../../domain/TeamMember.ts"
import { Clock } from "../Clock.ts"
import { PolicyService } from "../PolicyService.ts"
import { TeamMemberRepository } from "../TeamMemberRepository.ts"
import { AiSettingsStore } from "./AiSettingsStore.ts"
import { ModelProviders } from "./ModelProviders.ts"
import { TeamAiService } from "./TeamAiService.ts"
import { makeFakeAdapter, makeFakeLanguageModel, replyText } from "../../../test/test-layers/FakeLanguageModel.ts"

// Settings → AI: who may change it, the connection test, and that a key is
// never shown back.

const setup = (options: { readonly rejectKey?: string } = {}) => {
  const fake = makeFakeLanguageModel(Array.from({ length: 10 }, () => replyText("OK")))
  const anthropic = makeFakeAdapter(fake.model, options)
  const Base = Layer.mergeAll(
    TeamMemberRepository.layerInMemory,
    AiSettingsStore.layerInMemory,
    Clock.layerFixed("2026-12-11T10:00:00Z"),
    ModelProviders.layer({ anthropic: anthropic.adapter }),
  )
  const layer = TeamAiService.layer.pipe(Layer.provideMerge(PolicyService.layer.pipe(Layer.provideMerge(Base))))
  const run = <A, E>(program: Effect.Effect<A, E, TeamAiService>) =>
    Effect.runPromiseExit(Effect.gen(function*() {
      const repo = yield* TeamMemberRepository
      const now = DateTime.makeUnsafe(new Date("2026-01-01T00:00:00Z"))
      yield* repo.create(new TeamMember({ teamId: "t1", userId: "admin", role: "admin", createdAt: now }))
      yield* repo.create(new TeamMember({ teamId: "t1", userId: "member", role: "member", createdAt: now }))
      return yield* program
    }).pipe(Effect.provide(layer)))
  return { run, requests: fake.requests, connections: anthropic.connections }
}

const KEY = Redacted.make("sk-ant-api03-secret-7890")
const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "")

describe("TeamAiService", () => {
  it("tries the key, saves it, and shows only its last four characters", async () => {
    const { run, requests, connections } = setup()
    const exit = await run(Effect.gen(function*() {
      const ai = yield* TeamAiService
      yield* ai.save("t1", { provider: "anthropic", model: "claude-opus-5-5", apiKey: KEY }, "admin")
      return yield* ai.get("t1", "member")
    }))
    expect(Exit.isSuccess(exit) && exit.value).toEqual({
      providers: [{ id: "anthropic", label: "Anthropic (Claude)", suggestedModel: "claude-opus-5-5" }],
      settings: { provider: "anthropic", model: "claude-opus-5-5", keyHint: "••••7890", rating: "recommended", updatedAt: "2026-12-11T10:00:00.000Z" },
    })
    expect(JSON.stringify(exit)).not.toContain("secret-7890")
    expect(connections).toEqual([{ choice: { provider: "anthropic", model: "claude-opus-5-5" }, key: "sk-ant-api03-secret-7890" }])
    expect(requests).toHaveLength(1)
  })

  it("keeps the saved key when only the model changes", async () => {
    const { run, connections } = setup()
    const exit = await run(Effect.gen(function*() {
      const ai = yield* TeamAiService
      yield* ai.save("t1", { provider: "anthropic", model: "claude-opus-5-5", apiKey: KEY }, "admin")
      return yield* ai.save("t1", { provider: "anthropic", model: "claude-sonnet-5-5" }, "admin")
    }))
    expect(Exit.isSuccess(exit) && exit.value.settings).toMatchObject({ model: "claude-sonnet-5-5", keyHint: "••••7890", rating: "untested" })
    expect(connections.map((c) => c.key)).toEqual(["sk-ant-api03-secret-7890", "sk-ant-api03-secret-7890"])
  })

  it("explains a key the provider rejects, and saves nothing", async () => {
    const { run } = setup({ rejectKey: "sk-bad" })
    const exit = await run(Effect.gen(function*() {
      const ai = yield* TeamAiService
      yield* ai.save("t1", { provider: "anthropic", model: "claude-opus-5-5", apiKey: Redacted.make("sk-bad") }, "admin").pipe(Effect.ignore)
      return yield* ai.get("t1", "admin")
    }))
    expect(Exit.isSuccess(exit) && exit.value.settings).toBeUndefined()
    const saved = await run(Effect.gen(function*() {
      return yield* (yield* TeamAiService).save("t1", { provider: "anthropic", model: "claude-opus-5-5", apiKey: Redacted.make("sk-bad") }, "admin")
    }))
    expect(failure(saved)).toContain("ValidationError")
    expect(failure(saved)).toContain("rejected this key")
  })

  it("needs a key the first time, a valid model, and a provider this server has", async () => {
    const { run } = setup()
    const save = (input: Parameters<TeamAiService["Service"]["save"]>[1]) => run(Effect.gen(function*() {
      return yield* (yield* TeamAiService).save("t1", input, "admin")
    }))
    expect(failure(await save({ provider: "anthropic", model: "claude-opus-5-5" }))).toContain("Paste your Anthropic (Claude) API key")
    expect(failure(await save({ provider: "anthropic", model: "", apiKey: KEY }))).toContain("Choose a model")
    expect(failure(await save({ provider: "openai", model: "gpt-x", apiKey: KEY }))).toContain("isn't available on this Ferrit server")
  })

  it("only lets admins connect or remove a key; members can see the settings", async () => {
    const { run } = setup()
    const member = await run(Effect.gen(function*() {
      return yield* (yield* TeamAiService).save("t1", { provider: "anthropic", model: "claude-opus-5-5", apiKey: KEY }, "member")
    }))
    expect(failure(member)).toContain("NotAuthorized")
    const stranger = await run(Effect.gen(function*() {
      return yield* (yield* TeamAiService).get("t1", "stranger")
    }))
    expect(failure(stranger)).toContain("NotAuthorized")
    const removeByMember = await run(Effect.gen(function*() {
      return yield* (yield* TeamAiService).remove("t1", "member")
    }))
    expect(failure(removeByMember)).toContain("NotAuthorized")
  })

  it("hands AI features the team's model, or says no provider is connected", async () => {
    const { run } = setup()
    const none = await run(Effect.gen(function*() {
      return yield* (yield* TeamAiService).modelFor("t1")
    }))
    expect(failure(none)).toContain("AiNotConfigured")
    const connected = await run(Effect.gen(function*() {
      const ai = yield* TeamAiService
      yield* ai.save("t1", { provider: "anthropic", model: "claude-opus-5-5", apiKey: KEY }, "admin")
      return (yield* ai.modelFor("t1")).info
    }))
    expect(Exit.isSuccess(connected) && connected.value).toMatchObject({ provider: "anthropic", model: "claude-opus-5-5" })
    const removed = await run(Effect.gen(function*() {
      const ai = yield* TeamAiService
      yield* ai.save("t1", { provider: "anthropic", model: "claude-opus-5-5", apiKey: KEY }, "admin")
      yield* ai.remove("t1", "admin")
      return yield* ai.modelFor("t1")
    }))
    expect(failure(removed)).toContain("AiNotConfigured")
  })
})
