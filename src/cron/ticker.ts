/// <reference types="node" />
import { Effect } from "effect"

export const DEFAULT_TICK_INTERVAL_MS = 60_000

export interface TickerOptions {
  readonly intervalMs?: number | undefined
  readonly runImmediately?: boolean | undefined
  readonly onError?: ((error: unknown) => void) | undefined
}

export interface TickerHandle {
  readonly stop: () => void
}

/**
 * Node wiring for the 1-minute scheduler tick. Takes an already-built `tick`
 * effect (production layers are composed by the host, e.g. Lambda/EventBridge
 * in prod) and runs it immediately + on every interval. Overlapping runs are
 * safe: `CheckerService.tick` serializes via semaphore and re-selects due
 * monitors, so a slow tick is never double-counted.
 */
export const startTicker = (
  tick: () => Effect.Effect<unknown, unknown>,
  options: TickerOptions = {},
): TickerHandle => {
  const intervalMs = options.intervalMs ?? DEFAULT_TICK_INTERVAL_MS
  const onError = options.onError ??
    ((error: unknown) => {
      console.error(`[ferrit] scheduler tick failed: ${String(error)}`)
    })
  let stopped = false
  const run = (): void => {
    if (stopped) {
      return
    }
    Effect.runPromise(tick()).then(
      () => {},
      (error: unknown) => {
        if (!stopped) {
          onError(error)
        }
      },
    )
  }
  if (options.runImmediately ?? true) {
    run()
  }
  const timer = setInterval(run, intervalMs)
  timer.unref()
  return {
    stop: () => {
      stopped = true
      clearInterval(timer)
    },
  }
}
