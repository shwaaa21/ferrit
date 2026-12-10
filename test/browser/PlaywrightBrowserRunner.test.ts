import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Effect, ManagedRuntime, Redacted } from "effect"
import { BrowserRunner, type RunOptions } from "../../src/application/autotest/BrowserRunner.ts"
import { PlaywrightBrowserRunner } from "../../src/adapters/browser/PlaywrightBrowserRunner.ts"
import { parseAutoTestScript } from "../../src/domain/autotest/parseAutoTestScript.ts"
import { hasErrors } from "../../src/domain/autotest/AutoTestScript.ts"
import type { ActionResult, AutoTestResult } from "../../src/domain/autotest/AutoTestResult.ts"
import { startFixtureSite, type FixtureSite } from "./fixtureSite.ts"

// Real Chromium against the local fixture site: every runner principle in
// docs/auto-tests.md §5 has a test here. Short timeouts keep failures quick.

let site: FixtureSite
const runtime = ManagedRuntime.make(PlaywrightBrowserRunner.layer({ now: () => new Date("2026-12-10T10:00:00Z"), random: () => 0.5 }))

beforeAll(async () => {
  site = await startFixtureSite()
})
afterAll(async () => {
  await runtime.dispose()
  await site.close()
})

const run = (source: string, options: RunOptions = {}): Promise<AutoTestResult> => {
  const parsed = parseAutoTestScript(source.replaceAll("SITE", site.url))
  if (hasErrors(parsed)) throw new Error(`script doesn't parse: ${JSON.stringify(parsed.issues)}`)
  return runtime.runPromise(Effect.gen(function*() {
    return yield* (yield* BrowserRunner).run(parsed.script, { actionTimeoutMs: 2_000, blockPrivateNetwork: false, ...options })
  }))
}

const actions = (result: AutoTestResult): ReadonlyArray<ActionResult> => result.steps.flatMap((step) => step.actions)
const failure = (result: AutoTestResult): ActionResult | undefined => actions(result).find((a) => a.status === "failed")
const notes = (result: AutoTestResult): ReadonlyArray<string> => actions(result).flatMap((a) => a.notes)

describe("PlaywrightBrowserRunner", { timeout: 30_000 }, () => {
  it("runs a whole shopping auto test by visible names", async () => {
    const result = await run(`
# Find a product
Go to SITE
Accept cookies
Type "shoes" into "Search"
Click the button "Search"
Expect the title to contain "Results"
Click "Running shoe"

# Add it to the basket
Select "UK 9" from "Size"
Click "Add to basket"
Expect to see "Added to basket"
Expect the link "Basket" to contain "1"

# Check the basket
Go to /basket
Remember the text of css "#order" as order
Expect to see "{{order}}"`)
    expect(failure(result)).toBeUndefined()
    expect(result.status).toBe("passed")
    expect(result.steps.map((s) => [s.title, s.status])).toEqual([
      ["Find a product", "passed"],
      ["Add it to the basket", "passed"],
      ["Check the basket", "passed"],
    ])
    expect(notes(result)).toContain("Accepted cookies (OneTrust).")
    expect(notes(result)).toContain('Remembered order = "A-1001".')
    expect(result.finalTitle).toBe("Basket")
  })

  it("prefers an exact name over a partial one", async () => {
    const result = await run(`Go to SITE/search?q=shoe\nClick "Running shoe"\nExpect the title to be "Running shoe"`)
    expect(result.status).toBe("passed")
  })

  it("notes when several elements match, and picks the one asked for", async () => {
    const first = await run(`Go to SITE/search?q=shoe\nClick "Read more"\nExpect the title to be "Running shoe pro"`)
    expect(failure(first)?.error).toBeUndefined()
    expect(notes(first)).toContain('2 links matched "Read more"; used the first. Write "the second …" to pick another.')
    const second = await run(`Go to SITE/search?q=shoe\nClick the second link "Read more"\nExpect the title to be "Running shoe"`)
    expect(second.status).toBe("passed")
  })

  it("says when there are fewer matches than asked for", async () => {
    const result = await run(`Go to SITE/search?q=shoe\nClick the third link "Read more"`)
    expect(failure(result)?.error).toBe('wanted the third link "Read more", but only 2 match on the page.')
  })

  it("uses a pinned selector but reports the readable name", async () => {
    const result = await run(`Go to SITE/product/1\nSelect "UK 7" from "Size"\nClick "Add" using css "[data-test=add]"\nExpect to see "Added to basket"`)
    expect(result.status).toBe("passed")
  })

  it("suggests the closest name when a target isn't found", async () => {
    const result = await run(`Go to SITE/product/1\nClick "Add to bag"`)
    expect(failure(result)?.error).toBe('couldn\'t find "Add to bag" on the page. The closest is "Add to basket".')
  })

  it("explains disabled, hidden, covered and read-only targets", async () => {
    expect(failure(await run(`Go to SITE/states\nClick "Pay now"`))?.error).toBe('"Pay now" is disabled.')
    expect(failure(await run(`Go to SITE/states\nClick "Secret button"`))?.error).toBe('"Secret button" is on the page but hidden.')
    expect(failure(await run(`Go to SITE/states\nClick "Covered button"`))?.error)
      .toMatch(/^"Covered button" is covered by another element \(<div class="promo-overlay"/)
    expect(failure(await run(`Go to SITE/covered-by-banner\nClick "Buy now"`))?.error)
      .toBe('"Buy now" is covered by a cookie banner. Add "Accept cookies" (or "Reject cookies") before this line.')
    expect(failure(await run(`Go to SITE/basket\nType "x" into "Reference"`))?.error).toBe('"Reference" is read-only.')
  })

  it("lists a dropdown's options when the one asked for isn't there", async () => {
    const result = await run(`Go to SITE/product/1\nSelect "UK 12" from "Size"`)
    expect(failure(result)?.error).toBe('"Size" has no option "UK 12". Its options are "Choose a size", "UK 7", "UK 9".')
  })

  it("fails a wait that runs out instead of passing it, and skips the rest", async () => {
    const result = await run(`Go to SITE/login
Type "me@example.com" into "Email"
Type "{{secret.PASSWORD}}" into "Password"
Click the button "Sign in"
Expect to see "Welcome back"
Expect the URL to contain "/account"`, { secrets: new Map([["PASSWORD", Redacted.make("wrong-password-123")]]) })
    expect(result.status).toBe("failed")
    expect(result.failedLine).toBe(5)
    expect(failure(result)?.error).toBe('couldn\'t see "Welcome back" on the page.')
    expect(actions(result).map((a) => a.status)).toEqual(["passed", "passed", "passed", "passed", "failed", "skipped"])
    expect(result.screenshots.map((s) => s.name)).toEqual(["failure"])
  })

  it("never puts a secret's value in the result", async () => {
    const result = await run(`Go to SITE/login
Type "{{secret.PASSWORD}}" into "Password"
Expect the field "Password" to contain "nope"`, { secrets: new Map([["PASSWORD", Redacted.make("hunter2-secret")]]) })
    expect(result.status).toBe("failed")
    const text = JSON.stringify({ ...result, screenshots: [] })
    expect(text).not.toContain("hunter2-secret")
    expect(failure(result)?.error).toBe('the field "Password" shows "{{secret.PASSWORD}}", which doesn\'t contain "nope".')
    expect(actions(result)[1]?.description).toBe('Type "{{secret.PASSWORD}}" into "Password"')
  })

  it("logs in with a secret, waits for the next page, and checks it", async () => {
    const result = await run(`Go to SITE/login
Type "me@example.com" into "Email"
Type "{{secret.PASSWORD}}" into "Password"
Check "Remember me"
Expect "Remember me" to be checked
Click the button "Sign in"
Expect the URL to contain "/account"
Expect the title to be "Your account"
Expect to see "Welcome back"
Expect not to see "Wrong password"`, { secrets: new Map([["PASSWORD", Redacted.make("correct horse")]]) })
    expect(failure(result)).toBeUndefined()
  })

  it("waits for slow content to appear and disappear", async () => {
    const result = await run(`Go to SITE/slow\nWait for "Results" to appear\nWait for "Loading" to disappear\nExpect "Pay now" to be hidden`)
    expect(failure(result)).toBeUndefined()
  })

  it("fails a page that returns an error status, with the reason", async () => {
    const result = await run(`Go to SITE/error`)
    expect(failure(result)?.error).toBe(`${site.url}/error returned 500 Internal Server Error.`)
  })

  it("explains an unreachable site", async () => {
    const closed = await startFixtureSite()
    const url = closed.url
    await closed.close()
    const result = await run(`Go to ${url}/`)
    expect(failure(result)?.error).toBe(`couldn't reach ${url.replace("http://", "")}: the connection was refused.`)
  })

  it("fails a click that lands on an error page, at that click", async () => {
    const result = await run(`Go to SITE/broken-link\nClick "Old offer"\nExpect to see "Offer"`)
    expect(result.failedLine).toBe(2)
    expect(failure(result)?.error).toBe(`this led to ${site.url}/does-not-exist, which returned 404 Not Found.`)
  })

  it("notes redirects and a missing cookie banner", async () => {
    const result = await run(`Go to SITE/redirect\nAccept cookies`)
    expect(result.status).toBe("passed")
    expect(notes(result)).toContain(`Redirected to ${site.url}/basket.`)
    expect(notes(result)).toContain("No cookie banner appeared, so there was nothing to accept.")
  })

  it("collects console errors and failed requests as evidence", async () => {
    const result = await run(`Go to SITE/noisy\nWait 0.5 seconds`)
    expect(result.status).toBe("passed")
    expect(result.consoleErrors).toContain("tracking failed")
    expect(result.consoleErrors).toContain("Uncaught Error: boom")
    expect(result.failedRequests).toContainEqual({ method: "GET", url: `${site.url}/missing.js`, outcome: "404 Not Found" })
  })

  it("blocks requests by pattern and sends extra headers", async () => {
    const result = await run(`Go to SITE/noisy\nWait 0.5 seconds`, { blockRequests: ["missing.js"], extraHeaders: { "x-ferrit-test": "yes" } })
    expect(result.failedRequests.map((r) => r.url)).not.toContain(`${site.url}/missing.js`)
    expect(site.received.get("/noisy")?.["x-ferrit-test"]).toBe("yes")
  })

  it("follows a new tab and accepts dialogs, noting both", async () => {
    const tab = await run(`Go to SITE/tabs\nClick "Open basket"\nExpect to see "Your basket"`)
    expect(failure(tab)?.error).toBeUndefined()
    expect(notes(tab).some((n) => n.startsWith("A new tab opened"))).toBe(true)
    const dialog = await run(`Go to SITE/confirm\nClick "Delete"\nExpect to see "Deleted"`)
    expect(dialog.status).toBe("passed")
    expect(notes(dialog)).toContain('Accepted a confirm dialog: "Are you sure?".')
  })

  it("uses a real Chrome user agent, and a mobile one on mobile", async () => {
    await run(`Go to SITE/headers`)
    const desktop = String(site.received.get("/headers")?.["user-agent"])
    expect(desktop).toContain("Chrome/")
    expect(desktop).not.toContain("HeadlessChrome")
    await run(`Go to SITE/headers`, { device: "mobile" })
    expect(String(site.received.get("/headers")?.["user-agent"])).toContain("Mobile")
  })

  it("stops an auto test that runs past its time limit", async () => {
    const result = await run(`Go to SITE\nWait 5 seconds\nReload`, { runTimeoutMs: 2_000 })
    expect(result.status).toBe("failed")
    expect(failure(result)?.error).toBe("the auto test took longer than its 2s limit, so it was stopped here.")
    expect(actions(result).at(-1)?.status).toBe("skipped")
  })

  it("refuses private network addresses unless allowed", async () => {
    const result = await run(`Go to SITE`, { blockPrivateNetwork: true })
    expect(failure(result)?.error).toBe(`${site.url}/ is a private network address, which auto tests aren't allowed to visit.`)
  })

  it("takes named screenshots", async () => {
    const result = await run(`Go to SITE\nTake a screenshot called "home"`)
    expect(result.screenshots.map((s) => s.name)).toEqual(["home"])
    expect(result.screenshots[0]?.png.byteLength).toBeGreaterThan(1_000)
  })
})
