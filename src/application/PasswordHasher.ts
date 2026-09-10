import { Context, Effect, Layer } from "effect"

export class PasswordHasher extends Context.Service<PasswordHasher, {
  readonly hash: (password: string) => Effect.Effect<string>
  readonly verify: (password: string, hash: string) => Effect.Effect<boolean>
}>()("ferrit/PasswordHasher") {
  static readonly layerFake = Layer.succeed(
    PasswordHasher,
    PasswordHasher.of({
      hash: (password) => Effect.succeed(`hashed:${password}`),
      verify: (password, hash) => Effect.succeed(hash === `hashed:${password}`),
    }),
  )
}
