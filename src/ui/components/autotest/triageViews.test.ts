import { assert, describe, expect, it } from "vitest"
import { Component } from "@effect/ui"
import { HtmlServer } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect } from "effect"
import { TriageQuery, type TriageView } from "../../api/history.ts"
import { AlertSettingsMessage, AlertSettingsNoDeps, parseEmails, SaveAutoApply, SaveRecipients } from "./AlertSettings.ts"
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
  it("reads email addresses from free text", () => {
    expect(parseEmails("Oncall@example.com, you@example.com\nyou@example.com ; ops@example.com")).toEqual(["oncall@example.com", "you@example.com", "ops@example.com"])
  })

  story("saves recipients, and switches auto-apply on without losing other settings", () =>
    Effect.gen(function*() {
      const settings = { browser: "webkit" as const, device: "mobile" as const, blockRequests: ["ads"] }
      const s = yield* Story.make(AlertSettingsNoDeps, { monitorId: "m1", autoTestSettings: settings })
      s.loaded("recipients", ["a@example.com"])
      s.send(AlertSettingsMessage.UpdatedEmails({ value: "a@example.com, not-an-email" }))
      s.send(AlertSettingsMessage.SubmittedEmails())
      assert.strictEqual(s.model.error, "Enter email addresses, separated by commas.")
      s.send(AlertSettingsMessage.UpdatedEmails({ value: "a@example.com b@example.com" }))
      s.send(AlertSettingsMessage.SubmittedEmails()).expectExact(SaveRecipients)
      assert.deepStrictEqual(s.pending[0]?.command.args, { monitorId: "m1", emails: ["a@example.com", "b@example.com"] })
      s.resolve(SaveRecipients, AlertSettingsMessage.SucceededSaveEmails())
      s.send(AlertSettingsMessage.ToggledAutoApply({ value: true })).expectExact(SaveAutoApply)
      assert.deepStrictEqual(s.pending[0]?.command.args, { monitorId: "m1", settings: { ...settings, autoApplyFixes: true } })
      s.resolve(SaveAutoApply, AlertSettingsMessage.SucceededAutoApply())
    }))
})
