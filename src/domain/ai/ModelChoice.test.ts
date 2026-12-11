import { describe, expect, it } from "vitest"
import { maskKey, ratingFor, SUGGESTED_MODELS, validateModelChoice } from "./ModelChoice.ts"

describe("validateModelChoice", () => {
  it("accepts a provider and model", () => {
    expect(validateModelChoice({ provider: "anthropic", model: "claude-opus-5-5" })).toEqual([])
    expect(validateModelChoice({ provider: "openai", model: "some-model-2.1" })).toEqual([])
    expect(validateModelChoice({ provider: "google", model: "models/some-model" })).toEqual([])
  })

  it("requires a model id that looks like one", () => {
    expect(validateModelChoice({ provider: "anthropic", model: " " })).toEqual(["Choose a model."])
    expect(validateModelChoice({ provider: "anthropic", model: "my model!" })).toEqual(['"my model!" doesn\'t look like a model id.'])
  })

  it("rejects providers Ferrit doesn't know", () => {
    expect(validateModelChoice({ provider: "acme" as never, model: "x" })).toEqual(['"acme" isn\'t a provider Ferrit supports.'])
  })

  it("requires an https base URL for an OpenAI-compatible endpoint", () => {
    expect(validateModelChoice({ provider: "openai-compatible", model: "m" }))
      .toEqual(["An OpenAI-compatible endpoint needs its base URL, e.g. https://llm.example.com/v1."])
    expect(validateModelChoice({ provider: "openai-compatible", model: "m", baseUrl: "http://llm.example.com/v1" }))
      .toEqual(["The endpoint must use https://."])
    expect(validateModelChoice({ provider: "openai-compatible", model: "m", baseUrl: "nope" })).toEqual(['"nope" isn\'t a URL.'])
    expect(validateModelChoice({ provider: "openai-compatible", model: "m", baseUrl: "https://llm.example.com/v1" })).toEqual([])
  })

  it("suggests a starting model for Anthropic", () => {
    expect(SUGGESTED_MODELS.anthropic).toBe("claude-opus-5-5")
  })
})

describe("maskKey", () => {
  it("shows only the last four characters", () => {
    expect(maskKey("sk-test-abcdef1234")).toBe("••••1234")
    expect(maskKey("abc")).toBe("••••")
  })
})

describe("ratingFor", () => {
  it("rates models from the evaluation set and calls the rest untested", () => {
    expect(ratingFor("claude-opus-5-5")).toBe("recommended")
    expect(ratingFor(" claude-opus-5-5 ")).toBe("recommended")
    expect(ratingFor("some-other-model")).toBe("untested")
  })
})
