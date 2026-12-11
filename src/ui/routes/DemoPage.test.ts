import { assert, describe, expect, it } from "vitest"
import { Story, TestHost } from "@effect/ui/testing"
import { Effect, Layer } from "effect"
import { Router } from "@effect/ui"
import { renderToString } from "../testing.ts"
import { AppNavigation, AppRoute } from "../routes.ts"
import { DemoPage, DemoPageMessage, DemoPageNoDeps, demoStarterScript, KeepDemoRun, RunDemoTest } from "./DemoPage.ts"
import type { GuestRunResult } from "../../domain/demo/GuestRun.ts"

const shopUrl = "https://demo.test/demo/shop/index.html"

const passedRun: GuestRunResult = {
  status: "passed",
  durationMs: 1200,
  summary: "Passed in 1.2s",
  steps: [
    {
      line: 1,
      title: "Find a running shoe",
      status: "passed",
      actions: [{ line: 2, description: 'Click "Search"', status: "passed" }],
    },
  ],
}

const render = (): Promise<string> => renderToString(DemoPage, { shopUrl })

const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

describe("DemoPage", () => {
  it("shows the same-origin shop and the starter script", async () => {
    const html = await render()
    expect(html).toContain('src="/demo/shop/index.html"')
    expect(html).toContain('aria-label="Demo script"')
    expect(html).toContain(`Go to ${shopUrl}`)
    expect(html).toContain("Script looks good")
    expect(html).toContain("7 actions")
  })

  it("reads the starter script back in plain English", async () => {
    const html = await render()
    expect(html).toContain("Find a running shoe")
    expect(html).toContain('Type "running shoe" into "Search"')
    expect(html).toContain('Select "UK 9" from "Size"')
    expect(html).toContain('Expect to see "Added to basket"')
  })

  it("offers a real server-side run alongside the shop preview", async () => {
    const html = await render()
    expect(html).toContain("3. Run it for real")
    expect(html).toContain("Run this for real")
    expect(html).toContain("4. Try it in the shop")
  })

  it("explains why a run couldn't be kept after signing in, and invites another run", async () => {
    const html = await renderToString(DemoPage, { shopUrl, keepProblem: "expired" })
    expect(html).toContain("That run has expired. Run the test again to keep it.")
    expect(html).toContain("Run this for real")
  })

  it("links visitors to sign up and log in, and signed-in visitors back to the app", async () => {
    const guest = await render()
    expect(guest).toContain('href="/signup"')
    expect(guest).toContain('href="/login"')

    const signedIn = await renderToString(DemoPage, { shopUrl, signedIn: true })
    expect(signedIn).toContain('href="/"')
    expect(signedIn).not.toContain('href="/signup"')
  })

  story("steps forward and back, and stops at the ends", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DemoPageNoDeps, { shopUrl })
      assert.strictEqual(s.model.current, 0)
      s.send(DemoPageMessage.MovedStep({ delta: -1 }))
      assert.strictEqual(s.model.current, 0)
      s.send(DemoPageMessage.MovedStep({ delta: 1 }))
      assert.strictEqual(s.model.current, 1)
      s.send(DemoPageMessage.MovedStep({ delta: 100 }))
      assert.strictEqual(s.model.current, 6)
    }))

  story("starts the walkthrough again when the script changes", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DemoPageNoDeps, { shopUrl })
      s.send(DemoPageMessage.MovedStep({ delta: 3 }))
      assert.strictEqual(s.model.current, 3)
      s.send(DemoPageMessage.UpdatedScript({ value: 'Go to https://demo.test\nClick "Search"' }))
      assert.strictEqual(s.model.current, 0)
      s.send(DemoPageMessage.MovedStep({ delta: 5 }))
      assert.strictEqual(s.model.current, 1)
    }))

  story("asks the server to run the script and keeps the result it returns", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DemoPageNoDeps, { shopUrl })
      s.send(DemoPageMessage.ClickedRun())
        .expectExact(RunDemoTest)
        .resolve(RunDemoTest, DemoPageMessage.SucceededRun({ script: demoStarterScript(shopUrl), token: "claim-1", name: "Find a running shoe", result: passedRun }))
      assert.strictEqual(s.model.run?.token, "claim-1")
      assert.strictEqual(s.model.run?.result.status, "passed")
      s.send(DemoPageMessage.FailedRun({ message: "That took too long" }))
      assert.strictEqual(s.model.runError, "That took too long")
    }))

  story("keeps a finished run for a signed-in visitor by handing its token to the server", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DemoPageNoDeps, { shopUrl, signedIn: true })
      // Nothing to keep yet: the button does nothing rather than sending an empty token.
      s.send(DemoPageMessage.ClickedKeepRun()).expectNone()
      s.send(DemoPageMessage.SucceededRun({ script: demoStarterScript(shopUrl), token: "claim-1", name: "Find a running shoe", result: passedRun }))
      const keep = KeepDemoRun.make({ token: "claim-1" })
      s.send(DemoPageMessage.ClickedKeepRun())
        .expectExact(keep)
        .resolve(keep, DemoPageMessage.SucceededKeepRun({ monitorId: "m1" }))
      const toMonitor = AppNavigation.Monitor.push({ params: { id: "m1" } })
      s.expectExact(toMonitor).resolve(toMonitor, "navigated")
      assert.strictEqual(s.model.claimError, null)
    }))

  story("says why a run couldn't be kept and leaves the result on screen", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DemoPageNoDeps, { shopUrl, signedIn: true })
      s.send(DemoPageMessage.SucceededRun({ script: demoStarterScript(shopUrl), token: "claim-1", name: "Find a running shoe", result: passedRun }))
      const keep = KeepDemoRun.make({ token: "claim-1" })
      s.send(DemoPageMessage.ClickedKeepRun())
        .expectExact(keep)
        .resolve(keep, DemoPageMessage.FailedKeepRun({ message: "This run belongs to a different browser." }))
      assert.strictEqual(s.model.claimError, "This run belongs to a different browser.")
      assert.strictEqual(s.model.run?.token, "claim-1")
    }))

  it("offers the in-page Keep button once the session arrives after the page mounted", () =>
    Effect.runPromise(Effect.gen(function*() {
      // App mounts the playground before the session query resolves.
      const root = yield* TestHost.mount(DemoPageNoDeps, { shopUrl })
      root.send(DemoPageMessage.SucceededRun({ script: demoStarterScript(shopUrl), token: "claim-1", name: "Find a running shoe", result: passedRun }))
      yield* TestHost.settle
      expect(root.text()).toContain("Log in to keep it")
      root.setProps({ shopUrl, signedIn: true })
      yield* TestHost.settle
      expect(root.text()).toContain("It becomes an auto test in your first team.")
      expect(root.text()).not.toContain("Log in to keep it")
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.mergeAll(
        TestHost.layer(),
        // Nothing here runs or keeps a test; the layers only satisfy the page's requirements.
        RunDemoTest.toLayer(() => Effect.never),
        KeepDemoRun.toLayer(() => Effect.never),
        Router.memory({ routes: AppRoute, url: "/demo" }),
      )),
    )))

  story("drops the last run when the script changes, so Keep can't save a script that wasn't run", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DemoPageNoDeps, { shopUrl, signedIn: true })
      s.send(DemoPageMessage.SucceededRun({ script: demoStarterScript(shopUrl), token: "claim-1", name: "Find a running shoe", result: passedRun }))
      assert.strictEqual(s.model.run?.token, "claim-1")
      s.send(DemoPageMessage.UpdatedScript({ value: 'Go to https://demo.test\nClick "Basket"' }))
      assert.strictEqual(s.model.run, null)
      s.send(DemoPageMessage.ClickedKeepRun()).expectNone()
    }))

  story("ignores a run result for a script that was edited while it ran", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DemoPageNoDeps, { shopUrl, signedIn: true })
      const ranScript = s.model.script
      // The visitor edits the script while the run is in flight; its result then arrives.
      s.send(DemoPageMessage.UpdatedScript({ value: 'Go to https://demo.test\nClick "Basket"' }))
      s.send(DemoPageMessage.SucceededRun({ script: ranScript, token: "claim-1", name: "Find a running shoe", result: passedRun }))
      assert.strictEqual(s.model.run, null)
      s.send(DemoPageMessage.ClickedKeepRun()).expectNone()
    }))
})
