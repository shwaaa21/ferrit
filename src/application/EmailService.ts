import { Context, Effect, Layer } from "effect"
import type { EmailError } from "../domain/errors.ts"

export interface EmailMessage {
  readonly to: ReadonlyArray<string>
  readonly subject: string
  readonly body: string
}

export class EmailService extends Context.Service<EmailService, {
  readonly send: (message: EmailMessage) => Effect.Effect<void, EmailError>
}>()("ferrit/EmailService") {
  static readonly layerConsole = Layer.succeed(
    EmailService,
    EmailService.of({
      send: (message) =>
        Effect.gen(function*() {
          yield* Effect.logInfo(
            `email to=${message.to.join(",")} subject=${message.subject} body=${message.body}`,
          )
        }),
    }),
  )
}