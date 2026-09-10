import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import type { FetchFn } from "./HttpChecker.ts"
import { HttpChecker } from "./HttpChecker.ts"

const runCheck = (
  fetchFn: FetchFn,
  input: { url: string; timeoutMs: number; headers?: Record<string, string> },
) => {
  const TestLayer = HttpChecker.layerWithFetch(fetchFn)
  return Effect.runPromiseExit(
    Effect.gen(function*() {
      const checker = yield* HttpChecker
      return yield* checker.check(input)
    }).pipe(Effect.provide(TestLayer)),
  )
}

const okResponse = (status: number, location?: string) => ({
  status,
  headers: {
    get: (name: string) => (name.toLowerCase() === "location" ? (location ?? null) : null),
  },
})

describe("HttpChecker (live, stubbed fetch)", () => {
  it("returns statusCode and latency on success and forwards headers", async () => {
    const { Exit } = await import("effect")
    const seen: Array<{ url: string; headers: Record<string, string> }> = []
    const fetchFn: FetchFn = (url, init) =>
      Promise.resolve().then(() => {
        seen.push({ url, headers: init.headers })
        return okResponse(200)
      })
    const exit = await runCheck(fetchFn, {
      url: "https://example.com",
      timeoutMs: 3000,
      headers: { Authorization: "Bearer x", "X-Custom": "v" },
    })
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      expect(exit.value.statusCode).toBe(200)
      expect(typeof exit.value.latencyMs).toBe("number")
    }
    expect(seen.length).toBe(1)
    expect(seen[0]!.headers).toMatchObject({ Authorization: "Bearer x", "X-Custom": "v" })
  })

  it("returns CheckError Timeout when fetch exceeds timeoutMs", async () => {
    const fetchFn: FetchFn = () => new Promise(() => {})
    let kind: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const checker = yield* HttpChecker
        return yield* checker.check({ url: "https://example.com", timeoutMs: 30 })
      }).pipe(
        Effect.provide(HttpChecker.layerWithFetch(fetchFn)),
        Effect.catchTag("CheckError", (e) => {
          kind = e.kind
          return Effect.succeed(null as unknown as never)
        }),
      ),
    )
    expect(kind).toBe("Timeout")
  })

  it("rejects forbidden header without calling fetch", async () => {
    const { Exit } = await import("effect")
    let calls = 0
    const fetchFn: FetchFn = () => {
      calls += 1
      return Promise.resolve(okResponse(200))
    }
    const exit = await runCheck(fetchFn, {
      url: "https://example.com",
      timeoutMs: 3000,
      headers: { connection: "keep-alive" },
    })
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(String(exit.cause)).toContain("ValidationError")
    }
    expect(calls).toBe(0)
  })

  it("rejects SSRF urls without calling fetch", async () => {
    const { Exit } = await import("effect")
    let calls = 0
    const fetchFn: FetchFn = () => {
      calls += 1
      return Promise.resolve(okResponse(200))
    }
    const exit = await runCheck(fetchFn, { url: "http://169.254.169.254/meta", timeoutMs: 3000 })
    expect(Exit.isFailure(exit)).toBe(true)
    expect(calls).toBe(0)
  })

  it("follows at most one redirect, resolving relative locations", async () => {
    const { Exit } = await import("effect")
    const seen: Array<string> = []
    const fetchFn: FetchFn = (url) => {
      seen.push(url)
      return Promise.resolve(
        seen.length === 1 ? okResponse(301, "/next") : okResponse(200),
      )
    }
    const exit = await runCheck(fetchFn, { url: "https://example.com/old", timeoutMs: 3000 })
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      expect(exit.value.statusCode).toBe(200)
    }
    expect(seen).toEqual(["https://example.com/old", "https://example.com/next"])
  })

  it("treats a second consecutive redirect as failure (does not follow)", async () => {
    const { Exit } = await import("effect")
    let calls = 0
    const fetchFn: FetchFn = () => {
      calls += 1
      return Promise.resolve(okResponse(302, "https://example.com/loop"))
    }
    const exit = await runCheck(fetchFn, { url: "https://example.com/a", timeoutMs: 3000 })
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      expect(exit.value.statusCode).toBe(302)
    }
    expect(calls).toBe(2)
  })

  it("maps DNS failures to DnsError and connection failures to NetworkError", async () => {
    const dnsFetch: FetchFn = () =>
      Promise.reject(
        Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }),
      )
    const kinds: Array<string> = []
    const capture = (fetchFn: FetchFn) =>
      Effect.runPromise(
        Effect.gen(function*() {
          const checker = yield* HttpChecker
          return yield* checker.check({ url: "https://example.com", timeoutMs: 3000 })
        }).pipe(
          Effect.provide(HttpChecker.layerWithFetch(fetchFn)),
          Effect.catchTag("CheckError", (e) => {
            kinds.push(e.kind)
            return Effect.succeed(null as unknown as never)
          }),
        ),
      )
    await capture(dnsFetch)
    const netFetch: FetchFn = () => Promise.reject(new TypeError("fetch failed"))
    await capture(netFetch)
    expect(kinds).toEqual(["DnsError", "NetworkError"])
  })
})
