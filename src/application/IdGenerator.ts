import { Context, Effect, Layer } from "effect"

export class IdGenerator extends Context.Service<IdGenerator, {
  readonly generate: Effect.Effect<string>
}>()("ferrit/IdGenerator") {
  static readonly layerDeterministic = Layer.effect(
    IdGenerator,
    Effect.sync(() => {
      let counter = 0
      return IdGenerator.of({
        generate: Effect.sync(() => {
          counter += 1
          return `id-${counter}`
        }),
      })
    }),
  )

  static readonly layerUuid = Layer.succeed(
    IdGenerator,
    IdGenerator.of({
      generate: Effect.sync(() => crypto.randomUUID()),
    }),
  )
}
