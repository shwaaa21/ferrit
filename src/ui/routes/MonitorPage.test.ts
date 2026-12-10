import { assert, describe, expect, it } from "vitest"
import { Component, Router } from "@effect/ui"
import { HtmlServer } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect } from "effect"
import { CheckHistory, JourneyOptionsQuery, JourneyRunQuery, MonitorDetailQuery } from "../api/journeyQueries.ts"
import type { CheckRow, JourneyRun, MonitorDetail } from "../api/journeys.ts"
import { DeleteMonitor, MonitorPageMessage, MonitorPageNoDeps, RunCheck, SaveMonitor } from "./MonitorPage.ts"
import { AppRoute } from "../routes.ts"

const journey: MonitorDetail = {
  id: "m1",
  teamId: "t1",
  kind: "journey",
  name: "Checkout",
  url: "https://shop.example.com",
  intervalMinutes: 15,
  timeoutMs: 15000,
  paused: false,
  lastStatus: "down",
  lastCheckAt: "2026-12-10T10:00:00.000Z",
  script: 'Go to https://shop.example.com\nClick "Pay"',
  journeySettings: { browser: "webkit", device: "mobile" },
}

const history: ReadonlyArray<CheckRow> = [
  { id: "c2", checkedAt: "2026-12-10T10:00:00.000Z", success: false, latencyMs: 2100, errorTag: "JourneyFailed", errorMessage: 'Failed at line 2 after 2.1s: couldn\'t find "Pay" on the page.' },
  { id: "c1", checkedAt: "2026-12-10T09:45:00.000Z", success: true, latencyMs: 1500 },
]

const run: JourneyRun = {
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

const options = { enabled: true, browsers: ["chromium", "webkit"], devices: ["desktop", "mobile"], maxConcurrentRuns: 2, secrets: true } as const

const Page = Component.provide(MonitorPageNoDeps, [
  MonitorDetailQuery.toLayer(() => Effect.succeed(journey)),
  CheckHistory.toLayer(() => Effect.succeed(history)),
  JourneyRunQuery.toLayer(({ checkId }) => checkId === "c2" ? Effect.succeed(run) : Effect.never),
  JourneyOptionsQuery.toLayer(() => Effect.succeed({ ...options, browsers: [...options.browsers], devices: [...options.devices] })),
  RunCheck.layer,
  SaveMonitor.layer,
  DeleteMonitor.layer,
])

describe("MonitorPage (rendered)", () => {
  it("shows the journey, its latest run step by step, its script and history", async () => {
    const html = (await Effect.runPromise(HtmlServer.renderToHtml(Page, { id: "m1", teamId: "t1" }).pipe(
      Effect.provide(Router.memory({ routes: AppRoute, url: "/monitors/m1" })),
    ))).html
    for (const text of ["Checkout", ">Journey<", "Run now", "Pause", "Edit", "webkit · mobile", "Latest run", 'couldn\'t find "Pay" on the page.', "Recent checks", "Failed at line 2"]) {
      expect(html).toContain(text)
    }
    expect(html).toContain('aria-label="Journey script"')
  })
})

const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

describe("MonitorPage (logic)", () => {
  story("edits from the saved script and settings, and saves them", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "m1", teamId: "t1" })
      s.loaded("monitor", journey).loaded("history", history).loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices] }).loaded("run", run)
      s.send(MonitorPageMessage.ClickedEdit())
      assert.isTrue(s.model.editing)
      assert.strictEqual(s.model.draftScript, journey.script)
      assert.strictEqual(s.model.draftBrowser, "webkit")
      s.send(MonitorPageMessage.UpdatedDraftScript({ value: 'Go to https://shop.example.com\nClick "Pay now"' }))
      s.send(MonitorPageMessage.ClickedSave()).expectExact(SaveMonitor)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        id: "m1", teamId: "t1", name: "Checkout", script: 'Go to https://shop.example.com\nClick "Pay now"', intervalMinutes: 15, browser: "webkit", device: "mobile",
      })
      s.resolve(SaveMonitor, MonitorPageMessage.SucceededSaveMonitor())
      assert.isFalse(s.model.editing)
    }))

  story("runs a check now and shows that run", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "m1", teamId: "t1" })
      s.loaded("monitor", journey).loaded("history", history).loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices] }).loaded("run", run)
      s.send(MonitorPageMessage.ClickedRunNow()).expectExact(RunCheck)
      s.resolve(RunCheck, MonitorPageMessage.SucceededRunCheck({ checkId: "c9" }))
      assert.strictEqual(s.model.selectedCheckId, "c9")
      s.loaded("run", { ...run, checkId: "c9" })
    }))

  story("pauses, and asks before deleting", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(MonitorPageNoDeps, { id: "m1", teamId: "t1" })
      s.loaded("monitor", journey).loaded("history", history).loaded("options", { ...options, browsers: [...options.browsers], devices: [...options.devices] }).loaded("run", run)
      s.send(MonitorPageMessage.ClickedPauseToggle()).expectExact(SaveMonitor)
      assert.deepStrictEqual(s.pending[0]?.command.args, { id: "m1", teamId: "t1", paused: true })
      s.resolve(SaveMonitor, MonitorPageMessage.SucceededSaveMonitor())
      s.send(MonitorPageMessage.ClickedDelete())
      assert.isTrue(s.model.confirmingDelete)
      s.send(MonitorPageMessage.ClickedCancelDelete())
      assert.isFalse(s.model.confirmingDelete)
    }))
})
