import { existsSync } from "node:fs"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Effect, Exit, ManagedRuntime } from "effect"
import { chromium, firefox, webkit } from "playwright"
import { BrowserRunner, type BrowserName, type RunOptions } from "../../src/application/autotest/BrowserRunner.ts"
import { PlaywrightBrowserRunner, type PlaywrightRunnerConfig } from "../../src/adapters/browser/PlaywrightBrowserRunner.ts"
import { parseAutoTestScript } from "../../src/domain/autotest/parseAutoTestScript.ts"
import type { AutoTestResult } from "../../src/domain/autotest/AutoTestResult.ts"
import { startFixtureSite, type FixtureSite } from "./fixtureSite.ts"

// Runner options that need a real browser: concurrency and engine choice.
// Firefox and WebKit tests run only where those engines are installed
// (pnpm exec playwright install firefox webkit).

let site: FixtureSite
beforeAll(async () => {
  site = await startFixtureSite()
})
afterAll(async () => {
  await site.close()
})

const installed = (name: BrowserName): boolean => {
  const engine = { chromium, firefox, webkit }[name]
  try {
    return existsSync(engine.executablePath())
  } catch {
    return false
  }
}

const withRunner = async <A>(config: PlaywrightRunnerConfig, use: (runtime: ManagedRuntime.ManagedRuntime<BrowserRunner, never>) => Promise<A>): Promise<A> => {
  const runtime = ManagedRuntime.make(PlaywrightBrowserRunner.layer(config))
  try {
    return await use(runtime)
  } finally {
    await runtime.dispose()
  }
}

const runWith = (runtime: ManagedRuntime.ManagedRuntime<BrowserRunner, never>, source: string, options: RunOptions = {}) =>
  runtime.runPromiseExit(Effect.gen(function*() {
    const parsed = parseAutoTestScript(source.replaceAll("SITE", site.url))
    return yield* (yield* BrowserRunner).run(parsed.script, { actionTimeoutMs: 2_000, blockPrivateNetwork: false, ...options })
  }))

const passed = (exit: Exit.Exit<AutoTestResult, unknown>): AutoTestResult => {
  if (!Exit.isSuccess(exit)) throw new Error(`run failed: ${JSON.stringify(exit.cause)}`)
  return exit.value
}

const ONE_SECOND = `Go to SITE\nWait 1 second`

describe("runner concurrency", { timeout: 60_000 }, () => {
  it("runs up to maxConcurrentRuns auto tests at once", async () => {
    await withRunner({ maxConcurrentRuns: 3 }, async (runtime) => {
      await runWith(runtime, `Go to SITE`) // start the browser first so it isn't timed
      const started = Date.now()
      const results = await Promise.all([1, 2, 3].map(() => runWith(runtime, ONE_SECOND)))
      const elapsed = Date.now() - started
      expect(results.map((r) => passed(r).status)).toEqual(["passed", "passed", "passed"])
      expect(elapsed).toBeLessThan(2_500)
    })
  })

  it("queues runs beyond the limit instead of starting them", async () => {
    await withRunner({ maxConcurrentRuns: 1 }, async (runtime) => {
      await runWith(runtime, `Go to SITE`)
      const started = Date.now()
      await Promise.all([1, 2, 3].map(() => runWith(runtime, ONE_SECOND)))
      expect(Date.now() - started).toBeGreaterThanOrEqual(3_000)
    })
  })

  it("reports what the runner offers", async () => {
    await withRunner({ maxConcurrentRuns: 3, browsers: ["chromium", "firefox"] }, async (runtime) => {
      const runner = await runtime.runPromise(Effect.gen(function*() {
        return yield* BrowserRunner
      }))
      expect(runner.browsers).toEqual(["chromium", "firefox"])
      expect(runner.maxConcurrentRuns).toBe(3)
    })
  })
})

describe("browser choice", { timeout: 60_000 }, () => {
  it("records which browser ran the auto test", async () => {
    await withRunner({}, async (runtime) => {
      expect(passed(await runWith(runtime, `Go to SITE`)).browser).toMatch(/^chromium \d+\./)
    })
  })

  it("refuses an engine the runner doesn't offer, saying what it does offer", async () => {
    await withRunner({ browsers: ["chromium"] }, async (runtime) => {
      const exit = await runWith(runtime, `Go to SITE`, { browser: "webkit" })
      expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("This runner doesn't offer WebKit (Safari). It offers: Chromium.")
    })
  })

  for (const name of ["firefox", "webkit"] as const) {
    it.skipIf(!installed(name))(`runs an auto test in ${name}`, async () => {
      await withRunner({ browsers: [name] }, async (runtime) => {
        const result = passed(await runWith(runtime, `Go to SITE/login
Type "me@example.com" into "Email"
Check "Remember me"
Expect "Remember me" to be checked
Click the button "Sign in"
Expect to see "Wrong password"`, { browser: name }))
        expect(result.steps.flatMap((s) => s.actions).find((a) => a.status === "failed")?.error).toBeUndefined()
        expect(result.browser).toMatch(new RegExp(`^${name} `))
      })
    })
  }
})

describe("failure videos", { timeout: 60_000 }, () => {
  it("keeps a video of a failed run, and none of a passing one", async () => {
    await withRunner({}, async (runtime) => {
      const failed = passed(await runWith(runtime, `Go to SITE\nClick "There is no such button"`, { recordVideo: true, actionTimeoutMs: 1_000 }))
      const ok = passed(await runWith(runtime, `Go to SITE\nExpect to see "Search"`, { recordVideo: true }))
      expect(failed.status).toBe("failed")
      // WebM files start with the EBML header 1A 45 DF A3.
      expect([...(failed.video ?? new Uint8Array()).slice(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3])
      expect(ok.status).toBe("passed")
      expect(ok.video).toBeUndefined()
    })
  })
})

describe("browser lifecycle", { timeout: 60_000 }, () => {
  it("replaces a browser after its run limit, and on recycle, without breaking runs", async () => {
    await withRunner({ maxRunsPerBrowser: 1, maxConcurrentRuns: 2 }, async (runtime) => {
      const first = passed(await runWith(runtime, `Go to SITE\nExpect to see "Search"`))
      const second = passed(await runWith(runtime, `Go to SITE\nExpect to see "Search"`))
      // Recycle while a run is in progress: it finishes on its old browser.
      const during = runWith(runtime, ONE_SECOND)
      await new Promise((resolve) => setTimeout(resolve, 300))
      await runtime.runPromise(Effect.flatMap(BrowserRunner, (runner) => runner.recycle))
      const inProgress = passed(await during)
      const after = passed(await runWith(runtime, `Go to SITE\nExpect to see "Search"`))
      expect([first, second, inProgress, after].map((r) => r.status)).toEqual(["passed", "passed", "passed", "passed"])
    })
  })
})
