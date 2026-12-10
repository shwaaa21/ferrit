import { describe, expect, it } from "vitest"
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { ScriptEditor } from "./ScriptEditor.ts"
import { AutoTestRunView } from "./AutoTestRunView.ts"
import type { AutoTestRun } from "../../api/autoTests.ts"

/** Renders a view function inside a throwaway component. */
const render = async (view: (h: Html.H<never>) => unknown): Promise<string> => {
  const Wrapper = Html.component({ name: "W", model: Schema.Struct({}), message: Schema.Never }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => view(h as Html.H<never>) as never,
  })
  return (await Effect.runPromise(HtmlServer.renderToHtml(Wrapper, {}))).html
}

const editor = (value: string) => render((h) => ScriptEditor(h, { name: "script", value, onInput: () => undefined as never }))

describe("ScriptEditor", () => {
  it("confirms a valid script and counts its steps and actions", async () => {
    const html = await editor("# Home\nGo to https://shop.example.com\nExpect to see \"Shop\"")
    expect(html).toContain("✓ Script looks good")
    expect(html).toContain("1 step · 2 actions")
    expect(html).not.toContain('aria-label="Script problems"')
  })

  it("lists problems by line, with suggestions", async () => {
    const html = await editor('Go to https://shop.example.com\nClik "Sign in"\nWait 99 seconds')
    expect(html).toContain("2 problems to fix")
    expect(html).toContain("line 2")
    expect(html).toContain('unknown action "Clik". Did you mean "Click"?')
    expect(html).toContain("line 3")
  })

  it("shows problems the server found when the local check finds none", async () => {
    const html = await render((h) => ScriptEditor(h, {
      name: "script",
      value: "Go to https://shop.example.com",
      onInput: () => undefined as never,
      serverIssues: [{ line: 1, severity: "error", message: "Line 1: server says no" }],
    }))
    expect(html).toContain("server says no")
  })

  it("includes a script reference", async () => {
    expect(await editor("")).toContain("Script reference")
  })
})

const run: AutoTestRun = {
  checkId: "c1",
  monitorId: "m1",
  result: {
    status: "failed",
    browser: "chromium 159.0",
    startedAt: "2026-12-10T10:00:00.000Z",
    durationMs: 3200,
    failedLine: 4,
    finalUrl: "https://shop.example.com/login",
    steps: [{
      title: "Sign in",
      line: 1,
      status: "failed",
      actions: [
        { line: 2, description: "Go to https://shop.example.com/login", status: "passed", durationMs: 400, notes: ["Redirected to https://shop.example.com/login."] },
        { line: 4, description: 'Click "Sign in"', status: "failed", durationMs: 2000, notes: [], error: 'couldn\'t find "Sign in" on the page.' },
        { line: 5, description: 'Expect to see "Welcome"', status: "skipped", durationMs: 0, notes: [] },
      ],
    }],
    screenshots: [{ name: "failure", line: 4, url: "/api/checks/c1/screenshots/0" }],
    consoleErrors: ["Uncaught Error: boom"],
    failedRequests: [{ method: "GET", url: "https://shop.example.com/app.js", outcome: "404 Not Found" }],
  },
}

describe("AutoTestRunView", () => {
  it("shows each action's outcome, the failure, notes and evidence", async () => {
    const html = await render((h) => AutoTestRunView(h, run))
    expect(html).toContain("Failed")
    expect(html).toContain("in 3.2s")
    expect(html).toContain("Sign in")
    expect(html).toMatch(/data-status="passed"[\s\S]*Go to https:\/\/shop\.example\.com\/login/)
    expect(html).toContain('couldn\'t find "Sign in" on the page.')
    expect(html).toContain("Redirected to https://shop.example.com/login.")
    expect(html).toContain('data-status="skipped"')
    expect(html).toContain('src="/api/checks/c1/screenshots/0"')
    expect(html).toContain("At the failure · line 4")
    expect(html).toContain("Console errors (1)")
    expect(html).toContain("Failed requests (1)")
  })
})
