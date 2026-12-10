import { Context, Effect, Layer, type Redacted } from "effect"
import { Redacted as R } from "effect"
import type { NotAuthorized, RepositoryError } from "../../domain/errors.ts"
import { NotFound, ValidationError } from "../../domain/errors.ts"
import { Clock } from "../Clock.ts"
import { PolicyService } from "../PolicyService.ts"
import { SecretStore, type SecretInfo } from "./SecretStore.ts"

// Who may see and change a team's secrets: anyone in the team can list the
// names (to write {{secret.NAME}} in a script); only admins can set or remove
// values. Values are never returned.

/** Upper-case letters, digits and underscores, starting with a letter, as used in {{secret.NAME}}. */
const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/
export const MAX_SECRET_VALUE_LENGTH = 4096
export const MAX_SECRETS_PER_TEAM = 100

export const validateSecretName = (name: string): string | undefined =>
  SECRET_NAME.test(name) ? undefined : "Secret names use capital letters, digits and underscores, starting with a letter, e.g. SHOP_PASSWORD."

export class TeamSecretsService extends Context.Service<TeamSecretsService, {
  readonly list: (teamId: string, actorUserId: string) => Effect.Effect<ReadonlyArray<SecretInfo>, NotAuthorized | RepositoryError>
  readonly set: (
    teamId: string,
    name: string,
    value: Redacted.Redacted<string>,
    actorUserId: string,
  ) => Effect.Effect<void, ValidationError | NotAuthorized | RepositoryError>
  readonly remove: (teamId: string, name: string, actorUserId: string) => Effect.Effect<void, NotFound | NotAuthorized | RepositoryError>
}>()("ferrit/TeamSecretsService") {
  static readonly layer = Layer.effect(
    TeamSecretsService,
    Effect.gen(function*() {
      const store = yield* SecretStore
      const policy = yield* PolicyService
      const clock = yield* Clock

      return TeamSecretsService.of({
        list: Effect.fn("TeamSecretsService.list")(function*(teamId: string, actorUserId: string) {
          yield* policy.require(teamId, actorUserId, "read")
          return yield* store.list(teamId)
        }),
        set: Effect.fn("TeamSecretsService.set")(function*(teamId: string, name: string, value: Redacted.Redacted<string>, actorUserId: string) {
          yield* policy.require(teamId, actorUserId, "admin")
          const nameProblem = validateSecretName(name)
          if (nameProblem !== undefined) return yield* new ValidationError({ field: "name", message: nameProblem })
          const raw = R.value(value)
          if (raw.length === 0 || raw.length > MAX_SECRET_VALUE_LENGTH) {
            return yield* new ValidationError({ field: "value", message: `A secret's value must be 1-${MAX_SECRET_VALUE_LENGTH} characters.` })
          }
          const existing = yield* store.list(teamId)
          if (!existing.some((s) => s.name === name) && existing.length >= MAX_SECRETS_PER_TEAM) {
            return yield* new ValidationError({ field: "name", message: `A team can keep at most ${MAX_SECRETS_PER_TEAM} secrets.` })
          }
          yield* store.set(teamId, name, value, actorUserId, yield* clock.now)
        }),
        remove: Effect.fn("TeamSecretsService.remove")(function*(teamId: string, name: string, actorUserId: string) {
          yield* policy.require(teamId, actorUserId, "admin")
          if (!(yield* store.remove(teamId, name))) return yield* new NotFound({ resource: "secret", id: name })
        }),
      })
    }),
  )
}
