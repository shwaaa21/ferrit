import { chromium, firefox, webkit, type Browser, type BrowserType } from "playwright"
import { Effect, Layer, Option, Semaphore } from "effect"
import { BROWSER_LABELS, BrowserRunner, DEFAULT_SESSION_TIMEOUT_MS, resolveRunOptions, type BrowserName, type SessionOptions } from "../../application/autotest/BrowserRunner.ts"
import { RunnerError } from "../../domain/errors.ts"
import { openEngine, runAutoTest } from "./runAutoTest.ts"
import { makeRecorder } from "./recorder.ts"

export interface PlaywrightRunnerConfig {
  /** Engines this runner offers. Each starts the first time an auto test needs it. Default: chromium only. */
  readonly browsers?: ReadonlyArray<BrowserName>
  /** AutoTests running at once; more wait their turn. Default 1. Size it to the machine (about 1 per CPU core and 1 GB of memory). */
  readonly maxConcurrentRuns?: number
  /** Show browser windows (local debugging). Default false. */
  readonly headless?: boolean
  /** Runs one browser process serves before it's replaced (memory leaks build up in long-lived browsers). Default 200. */
  readonly maxRunsPerBrowser?: number
  /** For tests: a fixed clock and random source. */
  readonly now?: () => Date
  readonly random?: () => number
}

const ENGINES: Record<BrowserName, BrowserType> = { chromium, firefox, webkit }

/** How long past its own time limit a run may take before its browser is treated as hung. */
const HARD_STOP_GRACE_MS = 30_000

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
        // Browser processes, one current per engine. Each counts its runs: a
        // browser that served `maxRunsPerBrowser` runs, crashed, or was recycled
        // is retired (no new runs) and closed once its last run ends, so leaks
        // in long-lived browsers can't build up.
        interface Entry {
          readonly name: BrowserName
          readonly browser: Promise<Browser>
          served: number
          active: number
          retired: boolean
        }
        const current = new Map<BrowserName, Entry>()
        const all = new Set<Entry>()
        const maxRuns = Math.max(1, config.maxRunsPerBrowser ?? 200)

        const closeBrowser = (entry: Entry) => {
          all.delete(entry)
          void entry.browser.then(
            (browser) => Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 10_000))]),
            () => undefined,
          ).catch(() => undefined)
        }
        const retire = (entry: Entry) => {
          entry.retired = true
          if (current.get(entry.name) === entry) current.delete(entry.name)
          if (entry.active === 0) closeBrowser(entry)
        }
        yield* Effect.addFinalizer(() =>
          Effect.promise(async () => {
            for (const entry of all) await (await entry.browser.catch(() => undefined))?.close().catch(() => undefined)
          })
        )

        /** A browser for one run or session, released (and closed if retired) when the scope ends. */
        const browserFor = (name: BrowserName) =>
          Effect.gen(function*() {
            if (!offered.includes(name)) {
              return yield* new RunnerError({ message: `This runner doesn't offer ${BROWSER_LABELS[name]}. It offers: ${offered.map((b) => BROWSER_LABELS[b]).join(", ")}.` })
            }
            let entry = current.get(name)
            if (entry === undefined) {
              const launching = ENGINES[name].launch({ headless: config.headless ?? true })
              const fresh: Entry = { name, browser: launching, served: 0, active: 0, retired: false }
              entry = fresh
              current.set(name, fresh)
              all.add(fresh)
              // A browser that crashes or is killed is never handed out again.
              launching.then((browser) => browser.on("disconnected", () => retire(fresh)), () => undefined)
            }
            const using = entry
            const browser = yield* Effect.tryPromise({
              try: () => using.browser,
              catch: (cause) => {
                retire(using)
                return new RunnerError({ message: `${BROWSER_LABELS[name]} couldn't start. Is it installed (pnpm exec playwright install ${name})?`, cause })
              },
            })
            yield* Effect.acquireRelease(
              Effect.sync(() => {
                using.active++
                using.served++
                if (using.served >= maxRuns) retire(using)
              }),
              () =>
                Effect.sync(() => {
                  using.active--
                  if (using.retired && using.active === 0) closeBrowser(using)
                }),
            )
            return { browser, entry: using }
          })

        const now = config.now ?? (() => new Date())
        const random = config.random ?? Math.random
        /** A fresh browser context driven one action at a time; holds a slot until its scope closes. */
        const openEngineSession = (options: SessionOptions) =>
          Effect.gen(function*() {
            const resolved = {
              ...resolveRunOptions(options),
              runTimeoutMs: Math.min(Math.max(1, options.sessionTimeoutMs ?? DEFAULT_SESSION_TIMEOUT_MS), 900_000),
            }
            yield* Effect.acquireRelease(slots.take(1), () => slots.release(1))
            const { browser } = yield* browserFor(resolved.browser)
            return yield* Effect.acquireRelease(
              Effect.tryPromise({
                try: () => openEngine(browser, resolved, { now, random, allowedHosts: options.allowedHosts }),
                catch: (cause) => new RunnerError({ message: "The browser couldn't open a page.", cause }),
              }),
              (opened) => Effect.promise(() => opened.finish().then(() => undefined, () => undefined)),
            )
          })

        return BrowserRunner.of({
          browsers: offered,
          maxConcurrentRuns,
          run: (script, options) => {
            const resolved = resolveRunOptions(options)
            return slots.withPermits(1)(
              Effect.scoped(Effect.gen(function*() {
                const { browser, entry } = yield* browserFor(resolved.browser)
                // The run stops itself at its time limit; this is the backstop for
                // a browser that has stopped responding altogether.
                const outcome = yield* Effect.tryPromise({
                  try: (signal) => runAutoTest(browser, script, resolved, { now, random, signal }),
                  catch: (cause) => new RunnerError({ message: "The test runner failed.", cause }),
                }).pipe(Effect.timeoutOption(`${resolved.runTimeoutMs + HARD_STOP_GRACE_MS} millis`))
                if (outcome._tag === "Some") return outcome.value
                retire(entry)
                return yield* new RunnerError({ message: `The browser stopped responding during the run, so it was restarted.` })
              })),
            )
          },
          recycle: Effect.sync(() => {
            for (const entry of [...current.values()]) retire(entry)
          }),
          openSession: (options) => openEngineSession(options).pipe(Effect.map((engine) => {
            const fail = (message: string) => (cause: unknown) => new RunnerError({ message, cause })
            return {
              perform: (action: Parameters<typeof engine.runAction>[0]) => Effect.tryPromise({ try: () => engine.runAction(action), catch: fail("The test runner failed.") }),
              look: () => Effect.tryPromise({ try: () => engine.look(), catch: fail("Couldn't read the page.") }),
              screenshot: () =>
                Effect.tryPromise({ try: () => engine.screenshot(), catch: fail("Couldn't take a screenshot.") }).pipe(Effect.map(Option.fromUndefinedOr)),
            }
          })),
          openRecorder: (options) => openEngineSession(options).pipe(Effect.map((engine) => {
            const recorder = makeRecorder(engine)
            const fail = (message: string) => (cause: unknown) => new RunnerError({ message, cause })
            return {
              record: (input: Parameters<typeof recorder.record>[0]) => Effect.tryPromise({ try: () => recorder.record(input), catch: fail("The recorder failed.") }),
              frame: () => Effect.tryPromise({ try: () => recorder.frame(), catch: fail("Couldn't capture the page.") }).pipe(Effect.map(Option.fromUndefinedOr)),
              viewport: () => Effect.sync(() => recorder.viewport()),
            }
          })),
        })

      }),
    ),
}
