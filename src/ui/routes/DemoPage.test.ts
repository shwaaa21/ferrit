import { assert, describe, expect, it } from "vitest"
import { Story, TestHost } from "@effect/ui/testing"
import { Effect } from "effect"
import { renderToString } from "../testing.ts"
import { DemoPage, DemoPageMessage } from "./DemoPage.ts"

const shopUrl = "https://demo.test/demo/shop/index.html"

const render = (props: { signedIn?: boolean } = {}): Promise<string> => renderToString(DemoPage, { shopUrl, ...props })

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

  it("runs nothing on the server: a real run needs an account", async () => {
    const html = await render()
    expect(html).not.toContain("Run this for real")
    expect(html).toContain("Create an account to run it")
    expect(html).toContain('href="/signup"')
    expect(html).toContain('href="/login"')
  })

  it("sends a signed-in visitor to make a real auto test instead", async () => {
    const html = await render({ signedIn: true })
    expect(html).toContain('href="/auto-tests/new"')
    expect(html).toContain('href="/"')
    expect(html).not.toContain('href="/signup"')
    expect(html).not.toContain("Create an account to run it")
  })

  it("follows the session when it arrives after the page mounted", () =>
    Effect.runPromise(Effect.gen(function*() {
      // App mounts the playground before the session query resolves.
      const root = yield* TestHost.mount(DemoPage, { shopUrl })
      yield* TestHost.settle
      expect(root.text()).toContain("Create an account to run it")
      root.setProps({ shopUrl, signedIn: true })
      yield* TestHost.settle
      expect(root.text()).not.toContain("Create an account to run it")
      expect(root.text()).toContain("New auto test")
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))))

  story("steps forward and back, and stops at the ends", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DemoPage, { shopUrl })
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
      const s = yield* Story.make(DemoPage, { shopUrl })
      s.send(DemoPageMessage.MovedStep({ delta: 3 }))
      assert.strictEqual(s.model.current, 3)
      s.send(DemoPageMessage.UpdatedScript({ value: 'Go to https://demo.test\nClick "Search"' }))
      assert.strictEqual(s.model.current, 0)
      s.send(DemoPageMessage.MovedStep({ delta: 5 }))
      assert.strictEqual(s.model.current, 1)
    }))
})
