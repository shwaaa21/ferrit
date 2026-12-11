import { describe, expect, it } from "vitest"
import { Effect, Redacted } from "effect"
import { EmailService, type EmailMessage } from "../../application/EmailService.ts"
import type { EmailError } from "../../domain/errors.ts"
import { ResendEmailService } from "./ResendEmailService.ts"

const apiKey = "re_test_0123456789secret"

interface Sent {
  readonly url: string
  readonly method: string
  readonly headers: Record<string, string>
  readonly body: Record<string, unknown>
}

/** A fetch that records each request and answers with `reply`. */
const fakeFetch = (reply: (call: number) => Response | Promise<Response>) => {
  const sent: Array<Sent> = []
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => {
      headers[key] = value
    })
    sent.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    })
    return reply(sent.length)
  }
  return { fetch, sent }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const message: EmailMessage = {
  to: ["ops@example.com", "oncall@example.com"],
  subject: "[Ferrit] Shop is down",
  body: "Monitor Shop is down.",
}

const layerWith = (fetch: typeof globalThis.fetch, timeoutMs?: number) =>
  ResendEmailService.layer({
    apiKey: Redacted.make(apiKey),
    from: "Ferrit <alerts@ferrit.test>",
    fetch,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  })

const send = (fetch: typeof globalThis.fetch, input: EmailMessage = message) =>
  Effect.runPromise(
    Effect.gen(function*() {
      const email = yield* EmailService
      return yield* email.send(input)
    }).pipe(Effect.provide(layerWith(fetch))),
  )

const sendError = (fetch: typeof globalThis.fetch, timeoutMs?: number): Promise<EmailError> =>
  Effect.runPromise(
    Effect.gen(function*() {
      const email = yield* EmailService
      return yield* email.send(message).pipe(Effect.flip)
    }).pipe(Effect.provide(layerWith(fetch, timeoutMs))),
  )

describe("ResendEmailService", () => {
  it("sends the message to Resend's emails API as plain text, from the configured sender", async () => {
    const resend = fakeFetch(() => json(200, { id: "email-1" }))
    await send(resend.fetch)
    expect(resend.sent).toHaveLength(1)
    const [request] = resend.sent
    expect(request?.url).toBe("https://api.resend.com/emails")
    expect(request?.method).toBe("POST")
    expect(request?.headers["authorization"]).toBe(`Bearer ${apiKey}`)
    expect(request?.headers["content-type"]).toBe("application/json")
    expect(request?.body).toEqual({
      from: "Ferrit <alerts@ferrit.test>",
      to: ["ops@example.com", "oncall@example.com"],
      subject: "[Ferrit] Shop is down",
      text: "Monitor Shop is down.",
    })
  })

  it("splits more than 50 recipients across requests, Resend's limit per email", async () => {
    const resend = fakeFetch(() => json(200, { id: "email" }))
    const to = Array.from({ length: 120 }, (_, i) => `person${i}@example.com`)
    await send(resend.fetch, { ...message, to })
    expect(resend.sent.map((request) => (request.body["to"] as Array<string>).length)).toEqual([50, 50, 20])
  })

  it("sends nothing when there's no one to send to", async () => {
    const resend = fakeFetch(() => json(200, { id: "email" }))
    await send(resend.fetch, { ...message, to: [] })
    expect(resend.sent).toHaveLength(0)
  })

  it("reports a rate limit as retryable, so alerts try again", async () => {
    const error = await sendError(fakeFetch(() => json(429, { name: "rate_limit_exceeded", message: "Too many requests" })).fetch)
    expect(error.kind).toBe("RateLimited")
    expect(error.retryable).toBe(true)
  })

  it("reports Resend's own failures as retryable", async () => {
    const error = await sendError(fakeFetch(() => json(503, { name: "internal_server_error", message: "Unavailable" })).fetch)
    expect(error.kind).toBe("ProviderError")
    expect(error.retryable).toBe(true)
  })

  it("doesn't retry what retrying can't fix: a bad key, an unverified sender, an invalid address", async () => {
    for (const status of [401, 403, 422]) {
      const error = await sendError(fakeFetch(() => json(status, { name: "validation_error", message: "Nope" })).fetch)
      expect(error.kind).toBe("ProviderError")
      expect(error.retryable).toBe(false)
      expect(error.message).toContain(String(status))
    }
  })

  it("reports a network failure as retryable", async () => {
    const error = await sendError(fakeFetch(() => Promise.reject(new TypeError("fetch failed"))).fetch)
    expect(error.kind).toBe("ProviderError")
    expect(error.retryable).toBe(true)
  })

  it("gives up on a request that hangs, as retryable", async () => {
    const error = await sendError(fakeFetch(() => new Promise<Response>(() => {})).fetch, 20)
    expect(error.retryable).toBe(true)
  })

  it("never puts the API key in an error", async () => {
    const error = await sendError(fakeFetch(() => json(401, { message: `API key ${apiKey} is invalid` })).fetch)
    expect(error.message).not.toContain(apiKey)
  })
})
