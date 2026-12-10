import { Context, type Effect } from "effect"
import type { ProviderId } from "../../domain/ai/ModelChoice.ts"
import type { ModelError } from "../../domain/errors.ts"

// The port every AI feature depends on: one provider-neutral "chat with tools"
// call. Adapters (adapters/ai/*) translate it to each provider's API, so the
// auto test authoring agent, recorder clean-up and fix suggestions never know
// which model they are talking to (ADR-020).

export type ModelPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly mediaType: "image/png" | "image/jpeg"; readonly base64: string }
  | { readonly type: "tool_call"; readonly id: string; readonly name: string; readonly input: unknown }
  | { readonly type: "tool_result"; readonly callId: string; readonly content: string; readonly isError?: boolean }

export interface ModelMessage {
  readonly role: "user" | "assistant"
  readonly content: ReadonlyArray<ModelPart>
}

export interface ModelTool {
  readonly name: string
  readonly description: string
  /** JSON Schema for the tool's input. Adapters ask for strict schema matching where the provider supports it. */
  readonly inputSchema: Readonly<Record<string, unknown>>
}

export interface ModelRequest {
  /** Fixed instructions. Adapters cache them where the provider supports prompt caching, so keep them stable. */
  readonly system: string
  readonly messages: ReadonlyArray<ModelMessage>
  readonly tools: ReadonlyArray<ModelTool>
  readonly maxOutputTokens: number
  /** How hard the model should think, mapped to each provider's nearest setting (or ignored). */
  readonly effort?: "low" | "medium" | "high"
}

export interface ModelUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  /** Input tokens served from the provider's prompt cache, when it reports them. */
  readonly cachedInputTokens: number
}

export interface ModelResponse {
  /** Text and tool calls, in the order the model produced them. */
  readonly content: ReadonlyArray<Extract<ModelPart, { type: "text" | "tool_call" }>>
  /** `tool_calls`: run the calls and send the results back. `length`: hit `maxOutputTokens`. */
  readonly stop: "done" | "tool_calls" | "length"
  readonly usage: ModelUsage
}

export interface ModelInfo {
  readonly provider: ProviderId
  readonly model: string
  /** Whether the model accepts images; when false, callers send text snapshots only. */
  readonly vision: boolean
}

export class LanguageModel extends Context.Service<LanguageModel, {
  readonly info: ModelInfo
  readonly respond: (request: ModelRequest) => Effect.Effect<ModelResponse, ModelError>
}>()("ferrit/LanguageModel") {}

export type LanguageModelShape = LanguageModel["Service"]
