import { Context, Effect, Layer, Option } from "effect"
import type { User } from "../domain/User.ts"
import type { RepositoryError } from "../domain/errors.ts"

export interface UserRecord {
  readonly user: User
  readonly hashedPassword: string
}

export class UserRepository extends Context.Service<UserRepository, {
  readonly findByEmail: (email: string) => Effect.Effect<Option.Option<UserRecord>, RepositoryError>
  readonly findById: (id: string) => Effect.Effect<Option.Option<UserRecord>, RepositoryError>
  readonly create: (user: User, hashedPassword: string) => Effect.Effect<User, RepositoryError>
}>()("ferrit/UserRepository") {
  static readonly layerInMemory = Layer.effect(
    UserRepository,
    Effect.sync(() => {
      const store = new Map<string, UserRecord>()
      const byEmail = new Map<string, string>()

      return UserRepository.of({
        findByEmail: (email) => {
          const id = byEmail.get(email.toLowerCase())
          const record = id ? store.get(id) ?? null : null
          return Effect.succeed(record === null ? Option.none() : Option.some(record))
        },
        findById: (id) => {
          const rec = store.get(id) ?? null
          return Effect.succeed(rec === null ? Option.none() : Option.some(rec))
        },
        create: (user, hashedPassword) =>
          Effect.sync(() => {
            store.set(user.id, { user, hashedPassword })
            byEmail.set(user.email.toLowerCase(), user.id)
            return user
          }),
      })
    }),
  )
}
