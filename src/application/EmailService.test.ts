import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { EmailService } from "./EmailService.ts"
import { EmailError } from "../domain/errors.ts"

describe("EmailService", () => {
  it("layerConsole delivers a message successfully", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const email = yield* EmailService
        return yield* email.send({
          to: ["ops@example.com"],
          subject: "[Ferrit] example.com is down",
          body: "Monitor My Shop is down.",
        })
      }).pipe(Effect.provide(EmailService.layerConsole)),
    )
    expect(result).toBeUndefined()
  })

  it("EmailError is a tagged error with a retryable flag", () => {
    const error = new EmailError({ kind: "ProviderError", message: "SES rejected", retryable: true })
    expect(error._tag).toBe("EmailError")
    expect(error.retryable).toBe(true)
  })
})