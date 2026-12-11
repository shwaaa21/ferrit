import { Context, Effect, Layer } from "effect"
import { BrowserRunner } from "../autotest/BrowserRunner.ts"

// The browser runner the /demo playground uses: a BrowserRunner of its own,
// with its own browser process and its own slots, so anonymous guest runs
// never take a slot that saved monitors' scheduled runs are waiting for.

export class DemoBrowserRunner extends Context.Service<DemoBrowserRunner, BrowserRunner["Service"]>()(
  "ferrit/DemoBrowserRunner",
) {
  /**
   * The demo runner built from `runner`. Pass a layer of its own (not the
   * one saved monitors use): a separate layer builds a separate runner.
   */
  static readonly fromRunner = <E, R>(runner: Layer.Layer<BrowserRunner, E, R>): Layer.Layer<DemoBrowserRunner, E, R> =>
    Layer.effect(
      DemoBrowserRunner,
      Effect.gen(function*() {
        return DemoBrowserRunner.of(yield* BrowserRunner)
      }),
    ).pipe(Layer.provide(runner))
}
