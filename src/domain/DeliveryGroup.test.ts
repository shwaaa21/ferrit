import { describe, expect, it } from "vitest"
import { DateTime, Effect } from "effect"
import {
  DeliveryGroup,
  emailDestinations,
  MAX_GROUP_DESTINATIONS,
  recipientEmails,
  validateGroupName,
} from "./DeliveryGroup.ts"
import type { ValidationError } from "./errors.ts"

const ok = <A>(effect: Effect.Effect<A, ValidationError>): A => Effect.runSync(effect)
const fails = <A>(effect: Effect.Effect<A, ValidationError>): ValidationError => Effect.runSync(Effect.flip(effect))

const at = DateTime.makeUnsafe(new Date("2026-12-11T10:00:00.000Z"))
const group = (id: string, emails: ReadonlyArray<string>) =>
  new DeliveryGroup({
    id,
    teamId: "t1",
    name: id,
    destinations: emails.map((address) => ({ kind: "email" as const, address })),
    addToNewMonitors: false,
    createdAt: at,
    updatedAt: at,
  })

describe("validateGroupName", () => {
  it("trims a name and keeps it", () => {
    expect(ok(validateGroupName("  On-call  "))).toBe("On-call")
  })

  it("refuses a blank or overlong name", () => {
    expect(fails(validateGroupName("   ")).field).toBe("name")
    expect(fails(validateGroupName("x".repeat(61))).field).toBe("name")
  })
})

describe("emailDestinations", () => {
  it("normalises addresses to lower case, drops duplicates and blanks", () => {
    expect(ok(emailDestinations([" OPS@example.com ", "ops@example.com", "", "oncall@example.com"]))).toEqual([
      { kind: "email", address: "ops@example.com" },
      { kind: "email", address: "oncall@example.com" },
    ])
  })

  it("allows a group with no one in it yet", () => {
    expect(ok(emailDestinations([]))).toEqual([])
  })

  it("says which address isn't valid", () => {
    const error = fails(emailDestinations(["ops@example.com", "not-an-email"]))
    expect(error.field).toBe("emails")
    expect(error.message).toContain("not-an-email")
  })

  it("caps a group's size", () => {
    const many = Array.from({ length: MAX_GROUP_DESTINATIONS + 1 }, (_, i) => `p${i}@example.com`)
    expect(fails(emailDestinations(many)).field).toBe("emails")
  })
})

describe("recipientEmails", () => {
  it("is everyone across a monitor's groups, once each", () => {
    const groups = [group("a", ["ops@example.com", "dev@example.com"]), group("b", ["dev@example.com", "ceo@example.com"])]
    expect(recipientEmails(groups)).toEqual(["ops@example.com", "dev@example.com", "ceo@example.com"])
  })

  it("is no one without groups", () => {
    expect(recipientEmails([])).toEqual([])
  })
})
