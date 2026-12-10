import { describe, expect, it } from "vitest"
import { Effect, Exit, Redacted } from "effect"
import { LanguageModel } from "./LanguageModel.ts"
import { ModelProviders } from "./ModelProviders.ts"
import { makeFakeAdapter, makeFakeLanguageModel, replyText } from "../../../test/test-layers/FakeLanguageModel.ts"

const key = Redacted.make("sk-test-1234")

/** Connects through a registry with the given adapters and returns the outcome. */
const connect = (adapters: Parameters<typeof ModelProviders.layer>[0], choice: Parameters<ModelProviders["Service"]["connect"]>[0], apiKey = key) =>
  Effect.runPromiseExit(
    Effect.gen(function*() {
      const providers = yield* ModelProviders
      return yield* providers.connect(choice, apiKey)
    }).pipe(Effect.provide(ModelProviders.layer(adapters))),
  )

describe("ModelProviders", () => {
  it("connects through the adapter for the chosen provider, passing the key", async () => {
    const { model } = makeFakeLanguageModel([])
    const anthropic = makeFakeAdapter(model)
    const openai = makeFakeAdapter(model)
    const exit = await connect({ anthropic: anthropic.adapter, openai: openai.adapter }, { provider: "openai", model: "some-model" })
    expect(Exit.isSuccess(exit) && exit.value.info).toEqual({ provider: "openai", model: "some-model", vision: true })
    expect(openai.connections).toEqual([{ choice: { provider: "openai", model: "some-model" }, key: "sk-test-1234" }])
    expect(anthropic.connections).toEqual([])
  })

  it("lists the providers this deployment supports", async () => {
    const { model } = makeFakeLanguageModel([])
    const available = await Effect.runPromise(
      Effect.gen(function*() {
        return (yield* ModelProviders).available
      }).pipe(
        Effect.provide(ModelProviders.layer({ anthropic: makeFakeAdapter(model).adapter, google: makeFakeAdapter(model).adapter })),
      ),
    )
    expect(available).toEqual(["anthropic", "google"])
  })

  it("fails with UnsupportedProvider when no adapter is registered", async () => {
    const exit = await connect({}, { provider: "google", model: "m" })
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("UnsupportedProvider")
  })

  it("rejects an invalid choice before calling any adapter", async () => {
    const { model } = makeFakeLanguageModel([])
    const compatible = makeFakeAdapter(model)
    const exit = await connect({ "openai-compatible": compatible.adapter }, { provider: "openai-compatible", model: "m" })
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("needs its base URL")
    expect(compatible.connections).toEqual([])
  })

  it("passes on the provider's refusal of a bad key", async () => {
    const { model } = makeFakeLanguageModel([])
    const exit = await connect({ anthropic: makeFakeAdapter(model, { rejectKey: "bad" }).adapter }, { provider: "anthropic", model: "claude-opus-5-5" }, Redacted.make("bad"))
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain('"kind":"Auth"')
  })

  it("lets a feature use whichever model it is given through the LanguageModel service", async () => {
    const { model, requests } = makeFakeLanguageModel([replyText("Go to https://shop.example.com")])
    const feature = Effect.gen(function*() {
      const llm = yield* LanguageModel
      const reply = yield* llm.respond({ system: "Write an auto test.", messages: [{ role: "user", content: [{ type: "text", text: "Open the shop" }] }], tools: [], maxOutputTokens: 1000 })
      return reply.content
    })
    const content = await Effect.runPromise(feature.pipe(Effect.provideService(LanguageModel, model)))
    expect(content).toEqual([{ type: "text", text: "Go to https://shop.example.com" }])
    expect(requests).toHaveLength(1)
  })

  it("never shows the key when the choice is logged", () => {
    expect(String(key)).not.toContain("sk-test-1234")
  })
})
