import { describe, expect, it } from "vitest"
import { Effect, Exit, Redacted } from "effect"
import type { ModelRequest } from "../../application/ai/LanguageModel.ts"
import { anthropicAdapter, toAnthropicRequest } from "./AnthropicLanguageModel.ts"

// Through the real SDK, with fetch faked: checks what goes over the wire and
// how replies and errors come back through the port.

const request: ModelRequest = {
  system: "You write auto tests.",
  messages: [{ role: "user", content: [{ type: "text", text: "Log in to the shop." }] }],
  tools: [{ name: "run_line", description: "Runs one line.", inputSchema: { properties: { line: { type: "string" } }, required: ["line"] } }],
  maxOutputTokens: 8000,
  effort: "medium",
}

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": "req_test" } })

const message = (overrides: Record<string, unknown> = {}) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content: [
    { type: "thinking", thinking: "", signature: "sig-abc" },
    { type: "tool_use", id: "toolu_1", name: "run_line", input: { line: 'Click "Sign in"' } },
  ],
  stop_reason: "tool_use",
  stop_sequence: null,
  stop_details: null,
  usage: { input_tokens: 100, output_tokens: 20, cache_creation_input_tokens: 50, cache_read_input_tokens: 400 },
  ...overrides,
})

const respondWith = (response: () => Response, model = "claude-opus-5-5", input: ModelRequest = request) => {
  const sent: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = []
  const fetch: typeof globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    return response()
  }
  const exit = Effect.runPromiseExit(
    Effect.gen(function*() {
      const lm = yield* anthropicAdapter({ fetch })({ provider: "anthropic", model }, Redacted.make("sk-ant-test-9999"))
      return yield* lm.respond(input)
    }),
  )
  return { exit, sent }
}

describe("Anthropic adapter", () => {
  it("sends the system prompt, tools, effort, caching and refusal fallbacks", async () => {
    const { exit, sent } = respondWith(() => reply(message()))
    await exit
    const [call] = sent
    expect(call?.url).toContain("/v1/messages")
    expect(`${call?.headers.get("x-api-key") ?? ""} ${call?.headers.get("authorization") ?? ""}`).toContain("sk-ant-test-9999")
    expect(call?.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01")
    expect(call?.body).toMatchObject({
      model: "claude-opus-5-5",
      max_tokens: 8000,
      system: "You write auto tests.",
      output_config: { effort: "medium" },
      cache_control: { type: "ephemeral" },
      fallbacks: "default",
      tools: [{ name: "run_line", input_schema: { type: "object", required: ["line"] } }],
    })
    // Thinking is left to the model, and tool choice to the default (auto).
    expect(call?.body).not.toHaveProperty("thinking")
    expect(call?.body).not.toHaveProperty("tool_choice")
  })

  it("leaves out effort and fallbacks for models that don't take them", () => {
    const params = toAnthropicRequest("claude-haiku-4-5", request)
    expect(params).not.toHaveProperty("output_config")
    expect(params).not.toHaveProperty("fallbacks")
    expect(params).not.toHaveProperty("betas")
  })

  it("returns tool calls, keeps reasoning blocks to send back unchanged, and counts cached tokens", async () => {
    const { exit } = respondWith(() => reply(message()))
    const result = await exit
    expect(Exit.isSuccess(result) && result.value).toEqual({
      content: [
        { type: "provider_data", provider: "anthropic", data: { type: "thinking", thinking: "", signature: "sig-abc" } },
        { type: "tool_call", id: "toolu_1", name: "run_line", input: { line: 'Click "Sign in"' } },
      ],
      stop: "tool_calls",
      usage: { inputTokens: 550, outputTokens: 20, cachedInputTokens: 400 },
    })
  })

  it("sends provider data back exactly, and tool results with their call ids", () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig-abc" }
    const params = toAnthropicRequest("claude-opus-5-5", {
      ...request,
      messages: [
        ...request.messages,
        { role: "assistant", content: [{ type: "provider_data", provider: "anthropic", data: thinking }, { type: "tool_call", id: "toolu_1", name: "run_line", input: { line: "x" } }] },
        { role: "user", content: [{ type: "tool_result", callId: "toolu_1", content: "failed: no such button", isError: true }, { type: "image", mediaType: "image/png", base64: "iVBO" }] },
      ],
    })
    expect(params.messages.slice(1)).toEqual([
      { role: "assistant", content: [thinking, { type: "tool_use", id: "toolu_1", name: "run_line", input: { line: "x" } }] },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_1", content: "failed: no such button", is_error: true },
          { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBO" } },
        ],
      },
    ])
  })

  it("reports a refusal and the model that answered after a fallback", async () => {
    const refused = await respondWith(() => reply(message({ content: [], stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null } }))).exit
    expect(Exit.isSuccess(refused) && refused.value.stop).toBe("refused")
    const fellBack = await respondWith(() => reply(message({ model: "claude-opus-5", stop_reason: "end_turn", content: [{ type: "text", text: "Done.", citations: null }] }))).exit
    expect(Exit.isSuccess(fellBack) && fellBack.value).toMatchObject({ answeredBy: "claude-opus-5", stop: "done", content: [{ type: "text", text: "Done." }] })
  })

  it("explains a rejected key without echoing it", async () => {
    const { exit } = respondWith(() => reply({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, 401))
    const result = await exit
    expect(Exit.isFailure(result)).toBe(true)
    const text = JSON.stringify(result)
    expect(text).toContain("Anthropic rejected this API key")
    expect(text).not.toContain("sk-ant-test-9999")
  })

  it("marks rate limits as worth retrying", async () => {
    const { exit } = respondWith(() => reply({ type: "error", error: { type: "rate_limit_error", message: "slow down" } }, 429))
    const result = await exit
    expect(result).toMatchObject({ _tag: "Failure" })
    expect(JSON.stringify(result)).toContain('"retryable":true')
  })
})
