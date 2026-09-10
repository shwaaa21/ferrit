import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { MAX_ALERT_RECIPIENTS, validateAlertRecipients } from "./AlertChannel.ts"

type Result<A> = { readonly _tag: "ok"; readonly value: A } | {
  readonly _tag: "err"
  readonly error: unknown
}

const run = <A>(effect: Effect.Effect<A, unknown>): Result<A> =>
  Effect.runSync(
    effect.pipe(
      Effect.map((value): Result<A> => ({ _tag: "ok", value })),
      Effect.catch((error) => Effect.succeed<Result<A>>({ _tag: "err", error })),
    ),
  )

describe("validateAlertRecipients", () => {
  it("accepts 1-5 valid emails and returns them trimmed", () => {
    const out = run(validateAlertRecipients([" ops@example.com ", "oncall@example.com"]))
    expect(out._tag).toBe("ok")
    if (out._tag === "ok") {
      expect(out.value).toEqual(["ops@example.com", "oncall@example.com"])
    }
  })

  it("dedupes duplicate emails case-insensitively", () => {
    const out = run(
      validateAlertRecipients([
        "OPS@example.com",
        "ops@example.com",
        "oncall@example.com",
      ]),
    )
    expect(out._tag).toBe("ok")
    if (out._tag === "ok") {
      expect(out.value).toEqual(["ops@example.com", "oncall@example.com"])
    }
  })

  it(`returns ValidationError when more than ${MAX_ALERT_RECIPIENTS} unique recipients`, () => {
    const out = run(
      validateAlertRecipients([
        "a@example.com",
        "b@example.com",
        "c@example.com",
        "d@example.com",
        "e@example.com",
        "f@example.com",
      ]),
    )
    expect(out._tag).toBe("err")
    if (out._tag === "err") {
      expect((out.error as { _tag: string })._tag).toBe("ValidationError")
    }
  })

  it("returns ValidationError for an invalid email format", () => {
    const out = run(validateAlertRecipients(["not-an-email"]))
    expect(out._tag).toBe("err")
    if (out._tag === "err") {
      expect((out.error as { _tag: string })._tag).toBe("ValidationError")
    }
  })

  it("returns ValidationError for an empty recipient list", () => {
    const out = run(validateAlertRecipients([]))
    expect(out._tag).toBe("err")
    if (out._tag === "err") {
      expect((out.error as { _tag: string })._tag).toBe("ValidationError")
    }
  })
})