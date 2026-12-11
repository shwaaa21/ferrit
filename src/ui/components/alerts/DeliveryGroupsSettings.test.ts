import { assert, describe, expect, it } from "vitest"
import { Component } from "@effect/ui"
import { HtmlServer } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect } from "effect"
import { DeliveryGroupsQuery, type DeliveryGroupView } from "../../api/deliveryGroups.ts"
import {
  CreateDeliveryGroup,
  DeleteDeliveryGroup,
  DeliveryGroupCardMessage,
  DeliveryGroupCardNoDeps,
  DeliveryGroupsSettingsMessage,
  DeliveryGroupsSettingsNoDeps,
  SaveDeliveryGroup,
} from "./DeliveryGroupsSettings.ts"

const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
  it(name, () => Effect.runPromise(Effect.scoped(body())))

const monitors = [
  { id: "m1", name: "Shop" },
  { id: "m2", name: "Blog" },
  { id: "m3", name: "API" },
]
const onCall: DeliveryGroupView = { id: "g2", name: "On-call", emails: ["ops@example.com"], addToNewMonitors: false, monitorIds: ["m1"] }
const groups: ReadonlyArray<DeliveryGroupView> = [
  { id: "g1", name: "Default", emails: ["owner@example.com"], addToNewMonitors: true, monitorIds: ["m1", "m2", "m3"] },
  onCall,
]

const render = (teamGroups: ReadonlyArray<DeliveryGroupView>) =>
  Effect.runPromise(
    HtmlServer.renderToHtml(
      Component.provide(DeliveryGroupsSettingsNoDeps, [
        DeliveryGroupsQuery.toLayer(() => Effect.succeed(teamGroups)),
        // Nothing is clicked here; these only satisfy the components' requirements.
        CreateDeliveryGroup.toLayer(() => Effect.never),
        SaveDeliveryGroup.toLayer(() => Effect.never),
        DeleteDeliveryGroup.toLayer(() => Effect.never),
      ]),
      { teamId: "t1", monitors },
    ),
  ).then((out) => out.html)

describe("DeliveryGroupsSettings", () => {
  it("lists each group with who's in it, how many monitors use it, and whether new monitors do", async () => {
    const html = await render(groups)
    expect(html).toContain("Default")
    expect(html).toContain("owner@example.com")
    expect(html).toContain("All 3 monitors")
    expect(html).toContain("On-call")
    expect(html).toContain("1 of 3 monitors")
    expect(html).toMatch(/<input[^>]*name="addToNewMonitors"[^>]*checked/)
    expect(html).toContain("New delivery group")
  })

  it("invites the first group when there are none", async () => {
    expect(await render([])).toContain("No delivery groups yet")
  })

  story("creates a group once it has a name and every address is valid, then clears the form", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DeliveryGroupsSettingsNoDeps, { teamId: "t1", monitors })
      s.loaded("groups", groups)
      s.send(DeliveryGroupsSettingsMessage.SubmittedNewGroup())
      assert.strictEqual(s.model.error, "Give the group a name.")
      s.send(DeliveryGroupsSettingsMessage.UpdatedNewName({ value: "Night shift" }))
      s.send(DeliveryGroupsSettingsMessage.UpdatedNewEmails({ value: "night@example.com, nope" }))
      s.send(DeliveryGroupsSettingsMessage.SubmittedNewGroup())
      assert.strictEqual(s.model.error, "Enter email addresses, separated by commas.")
      s.send(DeliveryGroupsSettingsMessage.UpdatedNewEmails({ value: "Night@example.com\nlead@example.com" }))
      s.send(DeliveryGroupsSettingsMessage.ToggledNewAddToNewMonitors({ value: true }))
      s.send(DeliveryGroupsSettingsMessage.SubmittedNewGroup()).expectExact(CreateDeliveryGroup)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        teamId: "t1",
        input: { name: "Night shift", emails: ["night@example.com", "lead@example.com"], addToNewMonitors: true },
      })
      s.resolve(CreateDeliveryGroup, DeliveryGroupsSettingsMessage.SucceededCreateGroup())
      assert.deepStrictEqual({ name: s.model.newName, emails: s.model.newEmails, error: s.model.error }, { name: "", emails: "", error: null })
    }))
})

describe("DeliveryGroupCard", () => {
  const props = { teamId: "t1", group: onCall, monitors }

  story("saves edits to the name, addresses, new-monitor setting and the monitors that use it", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DeliveryGroupCardNoDeps, props)
      s.send(DeliveryGroupCardMessage.UpdatedName({ value: "On-call EU" }))
      s.send(DeliveryGroupCardMessage.UpdatedEmails({ value: "ops@example.com, eu@example.com" }))
      s.send(DeliveryGroupCardMessage.ToggledAddToNewMonitors({ value: true }))
      s.send(DeliveryGroupCardMessage.ToggledMonitor({ monitorId: "m2", on: true }))
      s.send(DeliveryGroupCardMessage.ToggledMonitor({ monitorId: "m1", on: false }))
      s.send(DeliveryGroupCardMessage.SubmittedGroup()).expectExact(SaveDeliveryGroup)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        teamId: "t1",
        groupId: "g2",
        input: { name: "On-call EU", emails: ["ops@example.com", "eu@example.com"], addToNewMonitors: true },
        monitorIds: ["m2"],
        previousMonitorIds: ["m1"],
      })
      s.resolve(SaveDeliveryGroup, DeliveryGroupCardMessage.SucceededSaveGroup())
      assert.strictEqual(s.model.saved, true)
    }))

  story("puts every monitor on the group in one click", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DeliveryGroupCardNoDeps, props)
      s.send(DeliveryGroupCardMessage.ClickedUseForAllMonitors())
      s.send(DeliveryGroupCardMessage.SubmittedGroup()).expectExact(SaveDeliveryGroup)
      const args = s.pending[0]?.command.args as { monitorIds: ReadonlyArray<string> } | undefined
      assert.deepStrictEqual(args?.monitorIds, ["m1", "m2", "m3"])
      s.resolve(SaveDeliveryGroup, DeliveryGroupCardMessage.SucceededSaveGroup())
    }))

  story("deletes only after a second click, and says what it was", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DeliveryGroupCardNoDeps, props)
      s.send(DeliveryGroupCardMessage.ClickedDelete()).expectNone()
      assert.strictEqual(s.model.confirmingDelete, true)
      s.send(DeliveryGroupCardMessage.ClickedCancelDelete())
      assert.strictEqual(s.model.confirmingDelete, false)
      s.send(DeliveryGroupCardMessage.ClickedDelete())
      s.send(DeliveryGroupCardMessage.ClickedConfirmDelete()).expectExact(DeleteDeliveryGroup)
      assert.deepStrictEqual(s.pending[0]?.command.args, { teamId: "t1", groupId: "g2", monitorIds: ["m1"] })
      s.resolve(DeleteDeliveryGroup, DeliveryGroupCardMessage.SucceededDeleteGroup())
      assert.strictEqual(s.model.confirmingDelete, false)
    }))

  story("refuses a bad address before saving", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(DeliveryGroupCardNoDeps, props)
      s.send(DeliveryGroupCardMessage.UpdatedEmails({ value: "nope" }))
      s.send(DeliveryGroupCardMessage.SubmittedGroup()).expectNone()
      assert.strictEqual(s.model.error, "Enter email addresses, separated by commas.")
    }))
})
