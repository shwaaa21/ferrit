import { Effect, Layer, Redacted } from "effect"
import { EmailService, type EmailMessage } from "../../application/EmailService.ts"
import { EmailError } from "../../domain/errors.ts"

// Sends email through Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email).
// Plain text only, from one configured sender on a domain verified in Resend.
// Errors say whether retrying could help, so AlertService knows to try again.

export interface ResendConfig {
  readonly apiKey: Redacted.Redacted<string>
  /** The sender, e.g. `Ferrit <alerts@example.com>`; its domain must be verified in Resend. */
  readonly from: string
  /** Default https://api.resend.com. */
  readonly baseUrl?: string | undefined
  /** How long one request may take. Default 10 seconds. */
  readonly timeoutMs?: number | undefined
  /** Tests pass a fake. Default: the global fetch. */
  readonly fetch?: typeof globalThis.fetch | undefined
}

/** Resend takes at most 50 recipients per email. */
const MAX_RECIPIENTS = 50
const DEFAULT_TIMEOUT_MS = 10_000

const chunks = <A>(items: ReadonlyArray<A>, size: number): ReadonlyArray<ReadonlyArray<A>> =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

/** What a failed response means for a retry. The provider's own message is logged, never returned. */
const errorForStatus = (status: number): EmailError =>
  status === 429
    ? new EmailError({ kind: "RateLimited", message: "Resend is rate limiting this account (429).", retryable: true })
    : status >= 500
    ? new EmailError({ kind: "ProviderError", message: `Resend failed (${status}).`, retryable: true })
    : new EmailError({
      kind: "ProviderError",
      // 401/403: the API key; 422: the sender's domain or an address. Retrying won't help.
      message: `Resend refused the email (${status}). Check RESEND_API_KEY, EMAIL_FROM's verified domain and the recipients.`,
      retryable: false,
    })

export const ResendEmailService = {
  layer: (config: ResendConfig): Layer.Layer<EmailService> => {
    const fetch = config.fetch ?? globalThis.fetch
    const url = `${(config.baseUrl ?? "https://api.resend.com").replace(/\/$/, "")}/emails`
    const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS

    const post = (message: EmailMessage, to: ReadonlyArray<string>) =>
      Effect.tryPromise({
        try: (signal) =>
          fetch(url, {
            method: "POST",
            headers: {
              authorization: `Bearer ${Redacted.value(config.apiKey)}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ from: config.from, to, subject: message.subject, text: message.body }),
            signal,
          }),
        catch: () => new EmailError({ kind: "ProviderError", message: "Couldn't reach Resend.", retryable: true }),
      }).pipe(
        Effect.timeoutOrElse({
          duration: `${timeoutMs} millis`,
          orElse: () => Effect.fail(new EmailError({ kind: "ProviderError", message: "Resend didn't answer in time.", retryable: true })),
        }),
        Effect.flatMap((response) =>
          response.ok
            ? Effect.void
            : Effect.promise(() => response.text().catch(() => "")).pipe(
              Effect.tap((detail) =>
                Effect.logWarning(`resend: ${response.status} ${detail.replaceAll(Redacted.value(config.apiKey), "[redacted]").slice(0, 500)}`)
              ),
              Effect.andThen(Effect.fail(errorForStatus(response.status))),
            )
        ),
      )

    return Layer.succeed(
      EmailService,
      EmailService.of({
        send: Effect.fn("ResendEmailService.send")(function*(message: EmailMessage) {
          for (const to of chunks(message.to, MAX_RECIPIENTS)) {
            yield* post(message, to)
          }
        }),
      }),
    )
  },
}
