import { Effect, Schema } from "effect"
import { ValidationError } from "./errors.ts"

// A delivery group: a team's named list of places an alert goes. A monitor
// alerts every group it uses. Destinations are typed so other kinds (Slack,
// webhooks) can join email later without reshaping groups.

export const MAX_GROUP_NAME_LENGTH = 60
export const MAX_GROUP_DESTINATIONS = 50

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const Destination = Schema.Struct({
  kind: Schema.Literal("email"),
  address: Schema.String,
})
export type Destination = typeof Destination.Type

export class DeliveryGroup extends Schema.Class<DeliveryGroup>("DeliveryGroup")({
  id: Schema.String,
  teamId: Schema.String,
  name: Schema.String,
  destinations: Schema.Array(Destination),
  /** New monitors in the team start out using this group. */
  addToNewMonitors: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}

/** The name every team's first group gets. */
export const DEFAULT_GROUP_NAME = "Default"

export const validateGroupName = (name: string): Effect.Effect<string, ValidationError> => {
  const trimmed = name.trim()
  return trimmed.length === 0 || trimmed.length > MAX_GROUP_NAME_LENGTH
    ? Effect.fail(new ValidationError({ field: "name", message: `A group name is 1-${MAX_GROUP_NAME_LENGTH} characters` }))
    : Effect.succeed(trimmed)
}

/** Email destinations from what someone typed: lower-cased, blanks and duplicates dropped. */
export const emailDestinations = (emails: ReadonlyArray<string>): Effect.Effect<ReadonlyArray<Destination>, ValidationError> =>
  Effect.gen(function*() {
    const unique: Array<string> = []
    for (const raw of emails) {
      const email = raw.trim().toLowerCase()
      if (email === "" || unique.includes(email)) continue
      if (!EMAIL_PATTERN.test(email)) {
        return yield* new ValidationError({ field: "emails", message: `Not an email address: ${email}` })
      }
      unique.push(email)
    }
    if (unique.length > MAX_GROUP_DESTINATIONS) {
      return yield* new ValidationError({ field: "emails", message: `A group holds at most ${MAX_GROUP_DESTINATIONS} addresses` })
    }
    return unique.map((address) => ({ kind: "email" as const, address }))
  })

/** Everyone a monitor's groups send email to, once each, in group order. */
export const recipientEmails = (groups: ReadonlyArray<DeliveryGroup>): ReadonlyArray<string> => {
  const emails: Array<string> = []
  for (const group of groups) {
    for (const destination of group.destinations) {
      if (destination.kind === "email" && !emails.includes(destination.address)) emails.push(destination.address)
    }
  }
  return emails
}
