import { Context, DateTime, Effect, Layer } from "effect"

export class Clock extends Context.Service<Clock, {
  readonly now: Effect.Effect<DateTime.Utc>
}>()("ferrit/Clock") {
  static readonly layerFixed = (iso: string) =>
    Layer.succeed(
      Clock,
      Clock.of({
        now: Effect.succeed(DateTime.makeUnsafe(new Date(iso))),
      }),
    )

  static readonly layerLive = Layer.succeed(
    Clock,
    Clock.of({
      now: Effect.sync(() => DateTime.nowUnsafe()),
    }),
  )
}
