import { Effect, Layer } from "effect"
import { EmailError } from "../../src/domain/errors.ts"
import type { EmailMessage } from "../../src/application/EmailService.ts"
import { EmailService } from "../../src/application/EmailService.ts"

const transientError = () =>
  new EmailError({ kind: "ProviderError", message: "SES temporary rejection", retryable: true })

/**
 * Programmable in-memory EmailService: records every send attempt and every
 * successful delivery. Configured to fail the next N sends, or to keep failing.
 */
export const makeFakeEmailService = () => {
  const calls: Array<EmailMessage> = []
  const delivered: Array<EmailMessage> = []
  let failuresRemaining = 0
  let failure: (() => EmailError) | null = null

  const layer = Layer.effect(
    EmailService,
    Effect.sync(() =>
      EmailService.of({
        send: (message) =>
          Effect.suspend(() => {
            calls.push(message)
            const error = failure !== null ? failure() : null
            if (failuresRemaining > 0) {
              failuresRemaining -= 1
              return Effect.fail(error ?? transientError())
            }
            if (error !== null) {
              return Effect.fail(error)
            }
            delivered.push(message)
            return Effect.void
          }),
      })
    ),
  )

  return {
    layer,
    /** Every send attempt, including retries that failed. */
    calls,
    /** Sends that were delivered successfully. */
    delivered,
    /** Fail the next `n` send attempts with a retryable error, then succeed. */
    failNTimes: (n: number) => {
      failuresRemaining = n
      failure = null
    },
    /** Always fail with the given error (defaults to a retryable provider error). */
    failAlways: (error?: EmailError) => {
      failuresRemaining = 0
      failure = () => error ?? transientError()
    },
    succeed: () => {
      failuresRemaining = 0
      failure = null
    },
  }
}

export type FakeEmailService = ReturnType<typeof makeFakeEmailService>