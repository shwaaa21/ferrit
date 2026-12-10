import { chromium, firefox, webkit, type Browser, type BrowserType } from "playwright"
import { Effect, Layer, Semaphore } from "effect"
import { BROWSER_LABELS, BrowserRunner, resolveRunOptions, type BrowserName } from "../../application/autotest/BrowserRunner.ts"
import { RunnerError } from "../../domain/errors.ts"
import { runAutoTest } from "./runAutoTest.ts"

export interface PlaywrightRunnerConfig {
  /** Engines this runner offers. Each starts the first time an auto test needs it. Default: chromium only. */
  readonly browsers?: ReadonlyArray<BrowserName>
  /** AutoTests running at once; more wait their turn. Default 1. Size it to the machine (about 1 per CPU core and 1 GB of memory). */
  readonly maxConcurrentRuns?: number
  /** Show browser windows (local debugging). Default false. */
  readonly headless?: boolean
  /** For tests: a fixed clock and random source. */
  readonly now?: () => Date
  readonly random?: () => number
}

const ENGINES: Record<BrowserName, BrowserType> = { chromium, firefox, webkit }

/**
 * BrowserRunner on Playwright. One process per engine for the layer's
 * lifetime, started on first use; every run gets its own fresh context (no
 * cookies, storage or cache carried over), closed when the run ends or is
 * interrupted. A semaphore caps how many runs share the machine.
 */
export const PlaywrightBrowserRunner = {
  layer: (config: PlaywrightRunnerConfig = {}) =>
    Layer.effect(
      BrowserRunner,
      Effect.gen(function*() {
        const offered: ReadonlyArray<BrowserName> = config.browsers !== undefined && config.browsers.length > 0 ? [...new Set(config.browsers)] : ["chromium"]
        const maxConcurrentRuns = Math.max(1, Math.floor(config.maxConcurrentRuns ?? 1))
        const slots = yield* Semaphore.make(maxConcurrentRuns)
        const launched = yield* Effect.acquireRelease(
          Effect.sync(() => new Map<BrowserName, Promise<Browser>>()),
          (browsers) =>
            Effect.promise(async () => {
              for (const browser of browsers.values()) await (await browser.catch(() => undefined))?.close()
            }),
        )

        const browserFor = (name: BrowserName) =>
          Effect.gen(function*() {
            if (!offered.includes(name)) {
              return yield* new RunnerError({ message: `This runner doesn't offer ${BROWSER_LABELS[name]}. It offers: ${offered.map((b) => BROWSER_LABELS[b]).join(", ")}.` })
            }
            let browser = launched.get(name)
            if (browser === undefined) {
              browser = ENGINES[name].launch({ headless: config.headless ?? true })
              launched.set(name, browser)
            }
            const starting = browser
            return yield* Effect.tryPromise({
              try: () => starting,
              catch: (cause) => {
                launched.delete(name)
                return new RunnerError({ message: `${BROWSER_LABELS[name]} couldn't start. Is it installed (pnpm exec playwright install ${name})?`, cause })
              },
            })
          })

        const now = config.now ?? (() => new Date())
        const random = config.random ?? Math.random
        return BrowserRunner.of({
          browsers: offered,
          maxConcurrentRuns,
          run: (script, options) => {
            const resolved = resolveRunOptions(options)
            return slots.withPermits(1)(
              Effect.gen(function*() {
                const browser = yield* browserFor(resolved.browser)
                return yield* Effect.tryPromise({
                  try: (signal) => runAutoTest(browser, script, resolved, { now, random, signal }),
                  catch: (cause) => new RunnerError({ message: "The test runner failed.", cause }),
                })
              }),
            )
          },
        })
      }),
    ),
}
