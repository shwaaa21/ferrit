import { Effect, Layer } from "effect"
import type { CheckErrorKind } from "../../src/domain/CheckResult.ts"
import { CheckError } from "../../src/domain/errors.ts"
import type { HttpCheckInput, HttpCheckOk } from "../../src/application/HttpChecker.ts"
import { HttpChecker } from "../../src/application/HttpChecker.ts"

export interface FakeCheckCall {
  readonly url: string
  readonly timeoutMs: number
  readonly headers: Readonly<Record<string, string>> | undefined
}

/** Programmable in-memory HttpChecker: records calls (incl. headers) for assertions. */
export const makeFakeHttpChecker = () => {
  const calls: Array<FakeCheckCall> = []
  let handler: (call: FakeCheckCall) => Effect.Effect<HttpCheckOk, CheckError> = () =>
    Effect.succeed({ statusCode: 200, latencyMs: 42 })

  const layer = Layer.succeed(
    HttpChecker,
    HttpChecker.of({
      check: (input: HttpCheckInput) =>
        Effect.suspend(() => {
          const call: FakeCheckCall = {
            url: input.url,
            timeoutMs: input.timeoutMs,
            headers: input.headers,
          }
          calls.push(call)
          return handler(call)
        }),
    }),
  )

  return {
    layer,
    calls,
    succeed: (statusCode = 200, latencyMs = 42) => {
      handler = () => Effect.succeed({ statusCode, latencyMs })
    },
    fail: (kind: CheckErrorKind, message = "boom") => {
      handler = () => Effect.fail(new CheckError({ kind, message }))
    },
    hang: () => {
      handler = () => Effect.never
    },
  }
}

export type FakeHttpChecker = ReturnType<typeof makeFakeHttpChecker>
