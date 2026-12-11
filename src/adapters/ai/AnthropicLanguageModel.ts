import Anthropic from "@anthropic-ai/sdk"
import { Effect, Redacted } from "effect"
import type { LanguageModelShape, ModelMessage, ModelPart, ModelRequest, ModelResponse } from "../../application/ai/LanguageModel.ts"
import type { ProviderAdapter } from "../../application/ai/ModelProviders.ts"
import type { ModelChoice } from "../../domain/ai/ModelChoice.ts"
import { ModelError } from "../../domain/errors.ts"

// The LanguageModel port on Anthropic's Messages API (ADR-020), through the
// official SDK. The translation functions are pure and exported for tests; the
// adapter itself only adds the client and error mapping.
//
// Rules this follows (docs/auto-tests.md §6.5):
// - Conversations are append-only: reasoning and fallback blocks come back as
//   `provider_data` and are sent back exactly as received.
// - Tool choice stays `auto`: current models reject forced tool use, so the
//   agent's prompt says which tool to call and the loop checks that it did.
// - Thinking is left to the model's default; effort is the control.
// - The fixed instructions and tools are cached (top-level automatic caching).
// - Refusal fallbacks are on for the models that support the server-side
//   `default` form, so a classifier false positive doesn't stop authoring.

const PROVIDER = "anthropic" as const

/** Models where the server-side refusal fallback (`fallbacks: "default"`) is offered. */
const DEFAULT_FALLBACK_MODELS: ReadonlySet<string> = new Set([
  "claude-fable-5-2",
  "claude-fable-5-1",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
])
const FALLBACK_BETA = "server-side-fallback-2026-07-01"

/** Models that accept `output_config.effort` (older ones reject it). */
const acceptsEffort = (model: string): boolean => /^claude-(opus-4-[5-9]|sonnet-4-[6-9]|(opus|sonnet|fable|mythos|haiku)-5)/.test(model)

type RequestParams = Anthropic.Beta.MessageCreateParamsNonStreaming

const toBlock = (part: ModelPart): Anthropic.Beta.BetaContentBlockParam | undefined => {
  switch (part.type) {
    case "text":
      return { type: "text", text: part.text }
    case "image":
      return { type: "image", source: { type: "base64", media_type: part.mediaType, data: part.base64 } }
    case "tool_call":
      return { type: "tool_use", id: part.id, name: part.name, input: part.input as Record<string, unknown> }
    case "tool_result":
      return { type: "tool_result", tool_use_id: part.callId, content: part.content, ...(part.isError === true ? { is_error: true } : {}) }
    case "provider_data":
      // Another provider's blocks mean nothing here: leave them out.
      return part.provider === PROVIDER ? (part.data as Anthropic.Beta.BetaContentBlockParam) : undefined
  }
}

const toMessage = (message: ModelMessage): Anthropic.Beta.BetaMessageParam => ({
  role: message.role,
  content: message.content.flatMap((part) => {
    const block = toBlock(part)
    return block === undefined ? [] : [block]
  }),
})

/** The Messages API request for a port request. */
export const toAnthropicRequest = (model: string, request: ModelRequest): RequestParams => {
  const fallbacks = DEFAULT_FALLBACK_MODELS.has(model)
  return {
    model,
    max_tokens: request.maxOutputTokens,
    system: request.system,
    messages: request.messages.map(toMessage),
    ...(request.tools.length === 0
      ? {}
      : {
        tools: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: { type: "object" as const, ...tool.inputSchema },
        })),
      }),
    ...(request.effort !== undefined && acceptsEffort(model) ? { output_config: { effort: request.effort } } : {}),
    cache_control: { type: "ephemeral" },
    ...(fallbacks ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
  }
}

const STOPS: Record<string, ModelResponse["stop"]> = {
  end_turn: "done",
  stop_sequence: "done",
  pause_turn: "done",
  compaction: "done",
  tool_use: "tool_calls",
  max_tokens: "length",
  model_context_window_exceeded: "length",
  refusal: "refused",
}

/** The port response for a Messages API response. Anything that isn't text or a tool call is kept as provider data. */
export const fromAnthropicMessage = (requestedModel: string, message: Anthropic.Beta.BetaMessage): ModelResponse => {
  const content = message.content.map((block): ModelResponse["content"][number] => {
    if (block.type === "text") return { type: "text", text: block.text }
    if (block.type === "tool_use") return { type: "tool_call", id: block.id, name: block.name, input: block.input }
    return { type: "provider_data", provider: PROVIDER, data: block }
  })
  const usage = message.usage
  const cached = usage.cache_read_input_tokens ?? 0
  return {
    content,
    stop: STOPS[message.stop_reason ?? "end_turn"] ?? "done",
    ...(message.model !== requestedModel ? { answeredBy: message.model } : {}),
    usage: {
      inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + cached,
      outputTokens: usage.output_tokens,
      cachedInputTokens: cached,
    },
  }
}

/** Plain-English errors with the right retry hint. Never includes the key. */
export const toModelError = (error: unknown): ModelError => {
  const make = (kind: ModelError["kind"], message: string, retryable: boolean) => new ModelError({ kind, provider: PROVIDER, message, retryable })
  if (error instanceof Anthropic.AuthenticationError) return make("Auth", "Anthropic rejected this API key. Check it in Settings → AI.", false)
  if (error instanceof Anthropic.PermissionDeniedError) return make("Auth", "This API key isn't allowed to use that model.", false)
  if (error instanceof Anthropic.NotFoundError) return make("InvalidRequest", "Anthropic doesn't know that model. Check the model id in Settings → AI.", false)
  if (error instanceof Anthropic.RateLimitError) return make("RateLimited", "Anthropic is rate-limiting this key. Try again in a minute.", true)
  if (error instanceof Anthropic.BadRequestError) return make("InvalidRequest", `Anthropic couldn't use the request: ${error.message}`, false)
  if (error instanceof Anthropic.APIConnectionError) return make("Unavailable", "Couldn't reach Anthropic. Try again shortly.", true)
  if (error instanceof Anthropic.APIError) {
    const status = error.status ?? 0
    return status >= 500 ? make("Unavailable", "Anthropic is having problems. Try again shortly.", true) : make("InvalidRequest", error.message, false)
  }
  return make("Unavailable", error instanceof Error ? error.message : "The request to Anthropic failed.", true)
}

export interface AnthropicAdapterOptions {
  /** For tests: a fetch to send requests through instead of the network. */
  readonly fetch?: typeof globalThis.fetch
  /** Per request. Default 2 minutes. */
  readonly timeoutMs?: number
}

const makeModel = (choice: ModelChoice, apiKey: Redacted.Redacted<string>, options: AnthropicAdapterOptions): LanguageModelShape => {
  const client = new Anthropic({
    apiKey: Redacted.value(apiKey),
    maxRetries: 2,
    timeout: options.timeoutMs ?? 120_000,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  })
  const model = choice.model.trim()
  return {
    info: { provider: PROVIDER, model, vision: true },
    respond: (request) =>
      Effect.tryPromise({
        try: (signal) => client.beta.messages.create(toAnthropicRequest(model, request), { signal }),
        catch: toModelError,
      }).pipe(Effect.map((message) => fromAnthropicMessage(model, message))),
  }
}

/** The adapter to register with ModelProviders. */
export const anthropicAdapter = (options: AnthropicAdapterOptions = {}): ProviderAdapter => (choice, apiKey) =>
  Effect.sync(() => makeModel(choice, apiKey, options))
