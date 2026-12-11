import { assert, describe, expect, it } from "vitest"
import { Component } from "@effect/ui"
import { HtmlServer } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect } from "effect"
import { TriageQuery, type TriageView } from "../../api/history.ts"
import { AlertSettingsMessage, AlertSettingsNoDeps, SaveAutoApply, SaveMonitorGroups } from "./AlertSettings.ts"
import { parseEmails } from "../../lib/emails.ts"
import { DeliveryGroupsQuery, MonitorDeliveryGroupsQuery, type DeliveryGroupView } from "../../api/deliveryGroups.ts"
import { ScriptHistoryMessage, ScriptHistoryNoDeps, UndoScript } from "./ScriptHistory.ts"
import { ApplyTriage, TriageCardMessage, TriageCardNoDeps } from "./TriageCard.ts"

const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

const BASE = 'Go to https://shop.example.com\nClick the button "Add to bag"'
const FIXED = BASE.replace("Add to bag", "Add to basket")
const triage: TriageView = {
  id: "tr1", monitorId: "m1", checkId: "c2", createdAt: "2026-12-11T10:00:00.000Z", verdict: "fix",
  explanation: "The button Add to bag is now Add to basket.", baseScript: BASE, proposedScript: FIXED,
  applied: "no", model: "claude-opus-5-5", inputTokens: 1200, outputTokens: 300,
}

const render = async (props: { monitorId: string; script: string; failing: boolean }, value: TriageView | null) =>
  (await Effect.runPromise(HtmlServer.renderToHtml(
    Component.provide(TriageCardNoDeps, [TriageQuery.toLayer(() => Effect.succeed(value)), ApplyTriage.layer]),
    props,
  ))).html

describe("TriageCard", () => {
  it("shows the fix as a diff with Apply while the auto test fails on the script it was made for", async () => {
    const html = await render({ monitorId: "m1", script: BASE, failing: true }, triage)
    expect(html).toContain("The site changed. This fix passed a test run:")
    expect(html).toContain("Apply fix")
    expect(html).toContain('aria-label="Added"')
  })

  it("hides an old verdict once the script has moved on, or the test passes", async () => {
    expect(await render({ monitorId: "m1", script: "Go to https://other.example.com", failing: true }, triage)).not.toContain("AI triage")
    expect(await render({ monitorId: "m1", script: BASE, failing: false }, triage)).not.toContain("AI triage")
    expect(await render({ monitorId: "m1", script: FIXED, failing: false }, { ...triage, applied: "auto" })).toContain("Ferrit updated the auto test")
  })

  story("applies the fix", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(TriageCardNoDeps, { monitorId: "m1", script: BASE, failing: true })
      s.loaded("triage", triage)
      s.send(TriageCardMessage.ClickedApply({ triageId: "tr1" })).expectExact(ApplyTriage)
      assert.deepStrictEqual(s.pending[0]?.command.args, { monitorId: "m1", triageId: "tr1" })
      s.resolve(ApplyTriage, TriageCardMessage.SucceededApply())
    }))
})

describe("ScriptHistory", () => {
  story("asks before undoing the last change", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(ScriptHistoryNoDeps, { monitorId: "m1" })
      s.loaded("versions", [
        { version: 2, script: FIXED, createdAt: "2026-12-11T10:00:00.000Z", author: { kind: "ai" as const }, note: "Renamed button." },
        { version: 1, script: BASE, createdAt: "2026-12-10T10:00:00.000Z", author: { kind: "user" as const, userId: "u1" } },
      ])
      s.send(ScriptHistoryMessage.ClickedUndo())
      assert.strictEqual(s.model.confirming, true)
      s.send(ScriptHistoryMessage.ClickedConfirmUndo()).expectExact(UndoScript)
      s.resolve(UndoScript, ScriptHistoryMessage.SucceededUndo())
      assert.strictEqual(s.model.confirming, false)
    }))
})

describe("AlertSettings", () => {
  const groups: ReadonlyArray<DeliveryGroupView> = [
    { id: "g1", name: "Default", emails: ["owner@example.com"], addToNewMonitors: true, monitorIds: ["m1"] },
    { id: "g2", name: "On-call", emails: ["ops@example.com", "dev@example.com"], addToNewMonitors: false, monitorIds: [] },
  ]
  const props = { monitorId: "m1", teamId: "t1", autoTestSettings: null }

  it("reads email addresses from free text", () => {
    expect(parseEmails("Oncall@example.com, you@example.com\nyou@example.com ; ops@example.com")).toEqual(["oncall@example.com", "you@example.com", "ops@example.com"])
  })

  story("turns the team's delivery groups on and off for this monitor", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AlertSettingsNoDeps, props)
      s.loaded("groups", groups).loaded("used", ["g1"])
      s.send(AlertSettingsMessage.ToggledGroup({ groupId: "g2", on: true })).expectExact(SaveMonitorGroups)
      assert.deepStrictEqual(s.pending[0]?.command.args, { monitorId: "m1", teamId: "t1", groupIds: ["g1", "g2"] })
      s.resolve(SaveMonitorGroups, AlertSettingsMessage.SucceededSaveGroups())
      s.loaded("used", ["g1", "g2"])
      s.send(AlertSettingsMessage.ToggledGroup({ groupId: "g1", on: false })).expectExact(SaveMonitorGroups)
      assert.deepStrictEqual(s.pending[0]?.command.args, { monitorId: "m1", teamId: "t1", groupIds: ["g2"] })
      s.resolve(SaveMonitorGroups, AlertSettingsMessage.FailedSaveGroups({ message: "Couldn't save" }))
      assert.strictEqual(s.model.error, "Couldn't save")
    }))

  story("switches auto-apply on without losing an auto test's other settings", () =>
    Effect.gen(function*() {
      const settings = { browser: "webkit" as const, device: "mobile" as const, blockRequests: ["ads"] }
      const s = yield* Story.make(AlertSettingsNoDeps, { ...props, autoTestSettings: settings })
      s.loaded("groups", groups).loaded("used", ["g1"])
      s.send(AlertSettingsMessage.ToggledAutoApply({ value: true })).expectExact(SaveAutoApply)
      assert.deepStrictEqual(s.pending[0]?.command.args, { monitorId: "m1", settings: { ...settings, autoApplyFixes: true } })
      s.resolve(SaveAutoApply, AlertSettingsMessage.SucceededAutoApply())
    }))

  const render = (teamGroups: ReadonlyArray<DeliveryGroupView>, used: ReadonlyArray<string>) =>
    Effect.runPromise(
      HtmlServer.renderToHtml(
        Component.provide(AlertSettingsNoDeps, [
          DeliveryGroupsQuery.toLayer(() => Effect.succeed(teamGroups)),
          MonitorDeliveryGroupsQuery.toLayer(() => Effect.succeed(used)),
          // Nothing is clicked here; these only satisfy the component's requirements.
          SaveMonitorGroups.toLayer(() => Effect.never),
          SaveAutoApply.toLayer(() => Effect.never),
        ]),
        props,
      ),
    ).then((out) => out.html)

  it("lists each group with who's in it, ticked when this monitor uses it, and links to manage them", async () => {
    const html = await render(groups, ["g1"])
    expect(html).toContain("Default")
    expect(html).toContain("owner@example.com")
    expect(html).toContain("On-call")
    expect(html).toContain("ops@example.com, dev@example.com")
    expect(html).toMatch(/<input[^>]*name="group-g1"[^>]*checked/)
    expect(html).not.toMatch(/<input[^>]*name="group-g2"[^>]*checked/)
    expect(html).toContain('href="/settings?tab=delivery"')
  })

  it("says when no one would be alerted", async () => {
    expect(await render(groups, [])).toContain("No one is alerted")
    expect(await render([], [])).toContain("No delivery groups yet")
  })
})
