import { assert, describe, expect, it } from "vitest"
import { Component, Router } from "@effect/ui"
import { HtmlServer } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect } from "effect"
import { CheckHistory, AutoTestOptionsQuery, AutoTestRunQuery, MonitorDetailQuery } from "../api/autoTestQueries.ts"
import type { CheckRow, AutoTestRun, MonitorDetail } from "../api/autoTests.ts"
import { DeleteMonitor, MonitorPageMessage, MonitorPageNoDeps, PollFix, RunCheck, SaveMonitor, StartFix, StopFix, tabsFor } from "./MonitorPage.ts"
import { AppRoute, type MonitorTab } from "../routes.ts"

const autoTest: MonitorDetail = {
  id: "m1",
  teamId: "t1",
  kind: "auto_test",
  name: "Checkout",
  url: "https://shop.example.com",
  intervalMinutes: 15,
  timeoutMs: 15000,
  paused: false,
  lastStatus: "down",
  lastCheckAt: "2026-12-10T10:00:00.000Z",
  script: 'Go to https://shop.example.com\nClick "Pay"',
  autoTestSettings: { browser: "webkit", device: "mobile" },
}

const http: MonitorDetail = {
  id: "h1",
  teamId: "t1",
  kind: "http",
  name: "API health",
  url: "https://api.example.com/health",
  intervalMinutes: 1,
  timeoutMs: 10000,
  paused: false,
  lastStatus: "up",
}

const history: ReadonlyArray<CheckRow> = [
  { id: "c2", checkedAt: "2026-12-10T10:00:00.000Z", success: false, latencyMs: 2100, errorTag: "AutoTestFailed", errorMessage: 'Failed at line 2 after 2.1s: couldn\'t find "Pay" on the page.' },
  { id: "c1", checkedAt: "2026-12-10T09:45:00.000Z", success: true, latencyMs: 1500 },
]

const run: AutoTestRun = {
  checkId: "c2",
  monitorId: "m1",
  result: {
    status: "failed",
    startedAt: "2026-12-10T10:00:00.000Z",
    durationMs: 2100,
    failedLine: 2,
    steps: [{ line: 1, status: "failed", actions: [
      { line: 1, description: "Go to https://shop.example.com", status: "passed", durationMs: 100, notes: [] },
      { line: 2, description: 'Click "Pay"', status: "failed", durationMs: 2000, notes: [], error: 'couldn\'t find "Pay" on the page.' },
    ] }],
    screenshots: [],
    consoleErrors: [],
    failedRequests: [],
  },
}

const options = { enabled: true, browsers: ["chromium", "webkit"] as Array<"chromium" | "webkit">, devices: ["desktop", "mobile"] as Array<"desktop" | "mobile">, maxConcurrentRuns: 2, secrets: true }

const renderPage = async (monitor: MonitorDetail, tab: MonitorTab, checkId?: string): Promise<string> => {
  const Page = Component.provide(MonitorPageNoDeps, [
    MonitorDetailQuery.toLayer(() => Effect.succeed(monitor)),
    CheckHistory.toLayer(() => Effect.succeed(history)),
    AutoTestRunQuery.toLayer(({ checkId: id }) => id === "c2" ? Effect.succeed(run) : Effect.never),
    AutoTestOptionsQuery.toLayer(() => Effect.succeed(options)),
    RunCheck.layer,
    SaveMonitor.layer,
    DeleteMonitor.layer,
    StartFix.layer,
    PollFix.layer,
    StopFix.layer,
  ])
  const props = { id: monitor.id, teamId: "t1", tab, ...(checkId === undefined ? {} : { checkId }) }
  return (await Effect.runPromise(HtmlServer.renderToHtml(Page, props).pipe(
    Effect.provide(Router.memory({ routes: AppRoute, url: `/monitors/${monitor.id}` })),
  ))).html
}

const activeTab = (html: string): string | undefined => /<a[^>]*data-tab="(\w+)"[^>]*aria-current="page"/.exec(html)?.[1]

describe("MonitorPage tabs (rendered)", () => {
  it("gives auto tests Overview, Runs, Script and Settings, and HTTP monitors Overview, Checks and Settings", () => {
    expect(tabsFor("auto_test")).toEqual(["overview", "runs", "script", "settings"])
    expect(tabsFor("http")).toEqual(["overview", "runs", "settings"])
  })

  it("shows the overview: details, the last check and recent checks", async () => {
    const html = await renderPage(autoTest, "overview")
    expect(activeTab(html)).toBe("overview")
    for (const text of ["Checkout", ">Auto test<", "Run now", "webkit · mobile", "1/2 passed", "Last check", 'couldn\'t find "Pay" on the page.', "See this run step by step"]) {
      expect(html).toContain(text)
    }
    expect(html).not.toContain('aria-label="Auto test script"')
  })

  it("shows the latest run step by step, and a chosen run from the URL", async () => {
    const latest = await renderPage(autoTest, "runs")
    expect(activeTab(latest)).toBe("runs")
    expect(latest).toContain("Latest run")
    expect(latest).toContain('aria-label="Auto test run"')
    expect(latest).toContain('href="/monitors/m1?tab=runs&amp;check=c1"')
    const chosen = await renderPage(autoTest, "runs", "c1")
    expect(chosen).toContain("Selected run")
  })

  it("shows the script on its own tab", async () => {
    const html = await renderPage(autoTest, "script")
    expect(html).toContain('aria-label="Auto test script"')
    expect(html).toContain("Edit script")
  })

  it("puts settings, pausing and deleting on the Settings tab", async () => {
    const html = await renderPage(autoTest, "settings")
    for (const text of ['aria-label="Monitor settings"', "Save settings", "Running on schedule", "Pause", "Delete monitor"]) {
      expect(html).toContain(text)
    }
  })

  it("labels an HTTP monitor's runs as Checks, lets its URL be edited, and has no Script tab", async () => {
    const html = await renderPage(http, "settings")
    expect(html).toContain(">HTTP<")
    expect(html).toContain(">Checks<")
    expect(html).not.toContain('data-tab="script"')
    expect(html).toContain('value="https://api.example.com/health"')
    // An HTTP monitor asked for the Script tab shows its overview instead.
    expect(activeTab(await renderPage(http, "script"))).toBe("overview")
  })
})

const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

describe("MonitorPage (logic)", () => {
  story("edits the script and saves only the script", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "m1", teamId: "t1", tab: "script" })
      s.loaded("monitor", autoTest).loaded("history", history).loaded("options", options)
      s.send(MonitorPageMessage.ClickedEditScript())
      assert.strictEqual(s.model.draftScript, autoTest.script)
      s.send(MonitorPageMessage.UpdatedDraftScript({ value: 'Go to https://shop.example.com\nClick "Pay now"' }))
      s.send(MonitorPageMessage.ClickedSaveScript()).expectExact(SaveMonitor)
      assert.deepStrictEqual(s.pending[0]?.command.args, { id: "m1", teamId: "t1", script: 'Go to https://shop.example.com\nClick "Pay now"' })
      s.resolve(SaveMonitor, MonitorPageMessage.SucceededSaveMonitor())
      assert.isNull(s.model.draftScript)
    }))

  story("won't save a script with problems", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "m1", teamId: "t1", tab: "script" })
      s.loaded("monitor", autoTest).loaded("history", history).loaded("options", options)
      s.send(MonitorPageMessage.ClickedEditScript())
      s.send(MonitorPageMessage.UpdatedDraftScript({ value: 'Go to https://shop.example.com\nClik "Pay"' }))
      s.send(MonitorPageMessage.ClickedSaveScript())
      assert.strictEqual(s.model.error, "Fix the script problems listed under the editor first.")
    }))

  story("saves an auto test's settings from the saved values plus edits, keeping the ones not on the form", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "m1", teamId: "t1", tab: "settings" })
      const saved = { ...autoTest, autoTestSettings: { browser: "webkit" as const, device: "mobile" as const, blockRequests: ["analytics"], autoApplyFixes: true } }
      s.loaded("monitor", saved).loaded("history", history).loaded("options", options)
      s.send(MonitorPageMessage.SelectedDraftDevice({ value: "desktop" }))
      s.send(MonitorPageMessage.ClickedSaveSettings()).expectExact(SaveMonitor)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        id: "m1", teamId: "t1", name: "Checkout", intervalMinutes: 15,
        autoTestSettings: { browser: "webkit", device: "desktop", blockRequests: ["analytics"], autoApplyFixes: true },
      })
      s.resolve(SaveMonitor, MonitorPageMessage.SucceededSaveMonitor())
      assert.strictEqual(s.model.saved, "Saved.")
    }))

  story("saves an HTTP monitor's URL and schedule", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "h1", teamId: "t1", tab: "settings" })
      s.loaded("monitor", http).loaded("history", history).loaded("options", options)
      s.send(MonitorPageMessage.UpdatedDraftUrl({ value: " https://api.example.com/ready " }))
      s.send(MonitorPageMessage.SelectedDraftInterval({ value: 5 }))
      s.send(MonitorPageMessage.ClickedSaveSettings()).expectExact(SaveMonitor)
      assert.deepStrictEqual(s.pending[0]?.command.args, { id: "h1", teamId: "t1", name: "API health", intervalMinutes: 5, url: "https://api.example.com/ready" })
      s.resolve(SaveMonitor, MonitorPageMessage.FailedSaveMonitor({ message: "URL must be an absolute http(s) URL", issues: [] }))
      assert.strictEqual(s.model.error, "URL must be an absolute http(s) URL")
    }))

  story("runs a check now, and shows why one couldn't run", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "m1", teamId: "t1", tab: "overview" })
      s.loaded("monitor", autoTest).loaded("history", history).loaded("options", options)
      s.send(MonitorPageMessage.ClickedRunNow()).expectExact(RunCheck)
      s.resolve(RunCheck, MonitorPageMessage.FailedRunCheck({ message: "The test runner is unavailable" }))
      assert.strictEqual(s.model.error, "The test runner is unavailable")
    }))

  story("pauses, and asks before deleting", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "m1", teamId: "t1", tab: "settings" })
      s.loaded("monitor", autoTest).loaded("history", history).loaded("options", options)
      s.send(MonitorPageMessage.ClickedPauseToggle()).expectExact(SaveMonitor)
      assert.deepStrictEqual(s.pending[0]?.command.args, { id: "m1", teamId: "t1", paused: true })
      s.resolve(SaveMonitor, MonitorPageMessage.SucceededSaveMonitor())
      s.send(MonitorPageMessage.ClickedDelete())
      assert.isTrue(s.model.confirmingDelete)
      s.send(MonitorPageMessage.ClickedCancelDelete())
      assert.isFalse(s.model.confirmingDelete)
    }))
})

describe("MonitorPage: Suggest a fix", () => {
  it("offers a fix suggestion under a failed run", async () => {
    const html = await renderPage(autoTest, "runs", "c2")
    expect(html).toContain("Suggest a fix")
  })

  story("asks the AI about the run shown, follows it, and applies the fix it found", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "m1", teamId: "t1", tab: "runs", checkId: "c2" })
      s.loaded("monitor", autoTest).loaded("history", history).loaded("options", { ...options, ai: true }).loaded("run", run)
      s.send(MonitorPageMessage.ClickedSuggestFix({ checkId: "c2" })).expectExact(StartFix)
      assert.deepStrictEqual(s.pending[0]?.command.args, { monitorId: "m1", checkId: "c2" })
      const view = { id: "job-9", kind: "repair", status: "running" as const, startedAt: "x", events: [], draft: "", monitorId: "m1", baseScript: autoTest.script ?? "" }
      s.resolve(StartFix, MonitorPageMessage.SucceededStartJob({ job: view }))
      const fixed = 'Go to https://shop.example.com\nClick "Pay now"'
      s.resolve(PollFix, MonitorPageMessage.PolledJob({
        job: {
          ...view,
          status: "finished",
          repair: { verdict: "fix", script: fixed, explanation: "The button Pay is now Pay now.", model: "claude-opus-5-5", usage: { turns: 2, inputTokens: 10, outputTokens: 2, cachedInputTokens: 0 } },
        },
      }))
      assert.strictEqual(s.model.fixJob?.repair?.verdict, "fix")
      s.send(MonitorPageMessage.ClickedApplyFix()).expectExact(SaveMonitor)
      assert.deepStrictEqual(s.pending[0]?.command.args, { id: "m1", teamId: "t1", script: fixed })
      s.resolve(SaveMonitor, MonitorPageMessage.SucceededSaveMonitor())
      assert.strictEqual(s.model.fixApplied, true)
      assert.strictEqual(s.model.saved, "Fix applied.")
    }))
})
