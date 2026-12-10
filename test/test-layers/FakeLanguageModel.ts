import { Effect, Redacted } from "effect"
import type { ModelChoice } from "../../src/domain/ai/ModelChoice.ts"
import { ModelError } from "../../src/domain/errors.ts"
import type { LanguageModelShape, ModelRequest, ModelResponse } from "../../src/application/ai/LanguageModel.ts"
import type { ProviderAdapter } from "../../src/application/ai/ModelProviders.ts"

const usage = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 }

/** A reply with text only, ending the turn. */
export const replyText = (text: string): ModelResponse => ({ content: [{ type: "text", text }], stop: "done", usage })

/** A reply asking for one tool call. */
export const replyToolCall = (name: string, input: unknown, id = `call-${name}`): ModelResponse => ({
  content: [{ type: "tool_call", id, name, input }],
  stop: "tool_calls",
  usage,
})

/**
 * A scripted model: answers each request with the next queued response and
 * records every request, so tests can check what an AI feature sent. Running
 * out of responses is a test failure, reported as an InvalidRequest.
 */
export const makeFakeLanguageModel = (responses: ReadonlyArray<ModelResponse>, info: Partial<LanguageModelShape["info"]> = {}) => {
  const requests: Array<ModelRequest> = []
  const queue = [...responses]
  const model: LanguageModelShape = {
    info: { provider: "anthropic", model: "fake-model", vision: true, ...info },
    respond: (request) =>
      Effect.suspend(() => {
        requests.push(request)
        const next = queue.shift()
        return next === undefined
          ? Effect.fail(new ModelError({ kind: "InvalidRequest", provider: "fake", message: "fake model has no more responses", retryable: false }))
          : Effect.succeed(next)
      }),
  }
  return { model, requests }
}

/**
 * A provider adapter that hands out `model` and records what it was connected
 * with. `rejectKey` makes it fail like a provider refusing a bad key.
 */
export const makeFakeAdapter = (model: LanguageModelShape, options: { readonly rejectKey?: string } = {}) => {
  const connections: Array<{ readonly choice: ModelChoice; readonly key: string }> = []
  const adapter: ProviderAdapter = (choice, apiKey) =>
    Effect.suspend(() => {
      const key = Redacted.value(apiKey)
      connections.push({ choice, key })
      return key === options.rejectKey
        ? Effect.fail(new ModelError({ kind: "Auth", provider: choice.provider, message: "The provider rejected this key.", retryable: false }))
        : Effect.succeed({ ...model, info: { ...model.info, provider: choice.provider, model: choice.model } })
    })
  return { adapter, connections }
}
