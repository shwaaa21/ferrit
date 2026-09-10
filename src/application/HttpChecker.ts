import { Context, Duration, Effect, Layer } from "effect"
import { assertSafeUrl } from "../domain/SsrfGuard.ts"
import { validateHeaders } from "../domain/Monitor.ts"
import { CheckError, ValidationError } from "../domain/errors.ts"

export interface HttpCheckInput {
  readonly url: string
  readonly timeoutMs: number
  readonly headers?: Readonly<Record<string, string>> | undefined
}

export interface HttpCheckOk {
  readonly statusCode: number
  readonly latencyMs: number
}

export interface FetchHeaders {
  readonly get: (name: string) => string | null
}

export interface FetchResponseLike {
  readonly status: number
  readonly headers: FetchHeaders
}

export interface FetchInit {
  readonly method: string
  readonly headers: Record<string, string>
  readonly redirect: "manual"
  readonly signal: AbortSignal
}

export type FetchFn = (url: string, init: FetchInit) => Promise<FetchResponseLike>

const REDIRECT_STATUS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 1

const errorCode = (cause: unknown): string | null => {
  if (typeof cause === "object" && cause !== null && "cause" in cause) {
    const inner = (cause as { cause?: unknown }).cause
    if (typeof inner === "object" && inner !== null && "code" in inner) {
      const code = (inner as { code?: unknown }).code
      return typeof code === "string" ? code : null
    }
  }
  return null
}

export const toCheckError = (cause: unknown): CheckError => {
  if (cause instanceof Error && (cause.name === "AbortError" || cause.name === "TimeoutError")) {
    return new CheckError({ kind: "Timeout", message: `Request timed out: ${cause.message}` })
  }
  const code = errorCode(cause)
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return new CheckError({ kind: "DnsError", message: `DNS lookup failed: ${String(cause)}` })
  }
  return new CheckError({ kind: "NetworkError", message: `Request failed: ${String(cause)}` })
}

const runFetch = (fetchFn: FetchFn) =>
  Effect.fn("HttpChecker.check")(function*(
    input: HttpCheckInput,
  ) {
    const url = yield* assertSafeUrl(input.url)
    const validated = input.headers !== undefined ? yield* validateHeaders(input.headers) : undefined
    const headers: Record<string, string> = validated !== undefined ? { ...validated } : {}
    const started = Date.now()
    const op = Effect.tryPromise({
      try: async () => {
        let current = url
        let followed = 0
        for (;;) {
          const response = await fetchFn(current, {
            method: "GET",
            headers: { ...headers },
            redirect: "manual",
            signal: AbortSignal.timeout(input.timeoutMs),
          })
          const location = response.headers.get("location")
          if (REDIRECT_STATUS.has(response.status) && location !== null && followed < MAX_REDIRECTS) {
            followed += 1
            current = new URL(location, current).toString()
            continue
          }
          return response.status
        }
      },
      catch: toCheckError,
    })
    const statusCode = yield* Effect.timeoutOrElse(op, {
      duration: Duration.millis(input.timeoutMs),
      orElse: () =>
        Effect.fail(
          new CheckError({ kind: "Timeout", message: `Request timed out after ${input.timeoutMs}ms` }),
        ),
    })
    return { statusCode, latencyMs: Date.now() - started }
  })

export class HttpChecker extends Context.Service<HttpChecker, {
  readonly check: (
    input: HttpCheckInput,
  ) => Effect.Effect<HttpCheckOk, CheckError | ValidationError>
}>()("ferrit/HttpChecker") {
  static readonly layerWithFetch = (fetchFn: FetchFn) =>
    Layer.succeed(
      HttpChecker,
      HttpChecker.of({ check: runFetch(fetchFn) }),
    )

  static readonly layerLive = HttpChecker.layerWithFetch((url, init) => globalThis.fetch(url, init))
}
