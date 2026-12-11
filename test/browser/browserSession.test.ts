import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Effect, ManagedRuntime, Option, Redacted } from "effect"
import { BrowserRunner, type SessionOptions } from "../../src/application/autotest/BrowserRunner.ts"
import { PlaywrightBrowserRunner } from "../../src/adapters/browser/PlaywrightBrowserRunner.ts"
import { parseScriptLine } from "../../src/domain/autotest/parseAutoTestScript.ts"
import type { Action } from "../../src/domain/autotest/AutoTestScript.ts"
import { startFixtureSite, type FixtureSite } from "./fixtureSite.ts"

// The step-by-step browser the authoring agent drives (docs/auto-tests.md §6.2).

let site: FixtureSite
const runtime = ManagedRuntime.make(PlaywrightBrowserRunner.layer({ now: () => new Date("2026-12-10T10:00:00Z"), random: () => 0.5 }))

beforeAll(async () => {
  site = await startFixtureSite()
})
afterAll(async () => {
  await runtime.dispose()
  await site.close()
})

const action = (line: string): Action => {
  const parsed = parseScriptLine(line.replaceAll("SITE", site.url), { line: 1, remembered: new Set(), hasBase: true })
  if (!parsed.ok) throw new Error(`bad line: ${line}: ${parsed.message}`)
  return parsed.action
}

const withSession = <A>(use: (session: Effect.Success<ReturnType<BrowserRunner["Service"]["openSession"]>>) => Effect.Effect<A, unknown>, options: Partial<SessionOptions> = {}) =>
  runtime.runPromise(Effect.scoped(Effect.gen(function*() {
    const runner = yield* BrowserRunner
    const session = yield* runner.openSession({ allowedHosts: ["127.0.0.1"], actionTimeoutMs: 2_000, blockPrivateNetwork: false, ...options })
    return yield* use(session)
  })))

describe("BrowserSession (Playwright)", { timeout: 30_000 }, () => {
  it("runs lines one at a time and shows the page as an accessibility snapshot", async () => {
    const outcome = await withSession((session) =>
      Effect.gen(function*() {
        const blank = yield* session.look()
        const goTo = yield* session.perform(action("Go to SITE"))
        const home = yield* session.look()
        const search = yield* session.perform(action('Type "shoes" into "Search"'))
        const missing = yield* session.perform(action('Click "Checkout now"'))
        const shot = yield* session.screenshot()
        return { blank, goTo, home, search, missing, shot }
      })
    )
    expect(outcome.blank.url).toBe("about:blank")
    expect(outcome.goTo.status).toBe("passed")
    expect(outcome.home.url).toBe(`${site.url}/`)
    expect(outcome.home.snapshot).toContain('link "Sign in"')
    expect(outcome.home.snapshot).toContain("Search")
    expect(outcome.search.status).toBe("passed")
    expect(outcome.missing.status).toBe("failed")
    expect(outcome.missing.error).toContain('couldn\'t find "Checkout now"')
    expect(Option.isSome(outcome.shot)).toBe(true)
  })

  it("won't go to a site outside the allowed hosts", async () => {
    const result = await withSession((session) => session.perform(action("Go to https://example.com/")))
    expect(result.status).toBe("failed")
    expect(result.error).toContain("outside this auto test's site")
  })

  it("never shows a secret's value in a snapshot", async () => {
    const snapshot = await withSession(
      (session) =>
        Effect.gen(function*() {
          yield* session.perform(action("Go to SITE/login"))
          yield* session.perform(action('Type "{{secret.PASSWORD}}" into "Email"'))
          return (yield* session.look()).snapshot
        }),
      { secrets: new Map([["PASSWORD", Redacted.make("correct horse")]]) },
    )
    expect(snapshot).not.toContain("correct horse")
  })
})
