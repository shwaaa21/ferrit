import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer } from "effect"
import { Team } from "../domain/Team.ts"
import { TeamMember, type TeamRole } from "../domain/TeamMember.ts"
import { Clock } from "./Clock.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"
import { MonitorService } from "./MonitorService.ts"
import { PolicyService } from "./PolicyService.ts"
import { TeamRepository } from "./TeamRepository.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"
import { DeliveryGroupRepository } from "./DeliveryGroupRepository.ts"
import { DeliveryGroupService } from "./DeliveryGroupService.ts"

const now = DateTime.makeUnsafe(new Date("2026-12-11T10:00:00.000Z"))

const makeLayer = () => {
  const deps = Layer.mergeAll(
    MonitorRepository.layerInMemory,
    TeamRepository.layerInMemory,
    TeamMemberRepository.layerInMemory,
    DeliveryGroupRepository.layerInMemory,
    Clock.layerFixed("2026-12-11T10:00:00.000Z"),
    IdGenerator.layerDeterministic,
  )
  const policy = PolicyService.layer.pipe(Layer.provideMerge(deps))
  return Layer.mergeAll(DeliveryGroupService.layer, MonitorService.layer).pipe(Layer.provideMerge(policy))
}

/** Team t1: owner, admin, member, viewer. Team t2: outsider owns it. */
const seed = Effect.gen(function*() {
  const teams = yield* TeamRepository
  const members = yield* TeamMemberRepository
  yield* teams.create(new Team({ id: "t1", name: "Shop", ownerId: "owner", createdAt: now, updatedAt: now }))
  yield* teams.create(new Team({ id: "t2", name: "Other", ownerId: "outsider", createdAt: now, updatedAt: now }))
  const roles: ReadonlyArray<readonly [string, string, TeamRole]> = [
    ["t1", "owner", "owner"],
    ["t1", "admin", "admin"],
    ["t1", "member", "member"],
    ["t1", "viewer", "viewer"],
    ["t2", "outsider", "owner"],
  ]
  for (const [teamId, userId, role] of roles) {
    yield* members.create(new TeamMember({ teamId, userId, role, createdAt: now }))
  }
})

const monitor = (teamId: string, name: string, userId = teamId === "t1" ? "owner" : "outsider") =>
  Effect.gen(function*() {
    const monitors = yield* MonitorService
    return yield* monitors.create({ teamId, kind: "http", name, url: `https://${name.toLowerCase()}.example.com`, intervalMinutes: 5 }, userId)
  })

const run = <A, E>(program: Effect.Effect<A, E, DeliveryGroupService | MonitorService | TeamRepository | TeamMemberRepository | DeliveryGroupRepository>) =>
  Effect.runPromise(Effect.gen(function*() {
    yield* seed
    return yield* program
  }).pipe(Effect.provide(makeLayer())))


describe("DeliveryGroupService", () => {
  it("lets an admin create a group, listed with the monitors that use it", async () => {
    const listed = await run(Effect.gen(function*() {
      const service = yield* DeliveryGroupService
      const created = yield* service.create({ teamId: "t1", name: " On-call ", emails: ["OPS@example.com"], addToNewMonitors: false }, "admin")
      const shop = yield* monitor("t1", "Shop")
      yield* service.setGroupMonitors(created.id, [shop.id], "admin")
      return yield* service.list("t1", "viewer")
    }))
    expect(listed).toHaveLength(1)
    expect(listed[0]?.group.name).toBe("On-call")
    expect(listed[0]?.group.destinations).toEqual([{ kind: "email", address: "ops@example.com" }])
    expect(listed[0]?.monitorIds).toHaveLength(1)
  })

  it("keeps group management to owners and admins", async () => {
    const error = await run(Effect.gen(function*() {
      const service = yield* DeliveryGroupService
      return yield* service.create({ teamId: "t1", name: "Mine", emails: [], addToNewMonitors: false }, "member").pipe(Effect.flip)
    }))
    expect(error._tag).toBe("NotAuthorized")
  })

  it("refuses a second group with the same name, whatever its case", async () => {
    const error = await run(Effect.gen(function*() {
      const service = yield* DeliveryGroupService
      yield* service.create({ teamId: "t1", name: "On-call", emails: [], addToNewMonitors: false }, "admin")
      return yield* service.create({ teamId: "t1", name: "on-CALL", emails: [], addToNewMonitors: false }, "admin").pipe(Effect.flip)
    }))
    expect(error._tag).toBe("Conflict")
  })

  it("says which address is wrong", async () => {
    const error = await run(Effect.gen(function*() {
      const service = yield* DeliveryGroupService
      return yield* service.create({ teamId: "t1", name: "On-call", emails: ["nope"], addToNewMonitors: false }, "admin").pipe(Effect.flip)
    }))
    expect(error._tag).toBe("ValidationError")
  })

  it("renames a group, replaces its addresses and changes whether new monitors use it", async () => {
    const updated = await run(Effect.gen(function*() {
      const service = yield* DeliveryGroupService
      const created = yield* service.create({ teamId: "t1", name: "On-call", emails: ["ops@example.com"], addToNewMonitors: false }, "admin")
      return yield* service.update(created.id, { name: "Night shift", emails: ["night@example.com"], addToNewMonitors: true }, "owner")
    }))
    expect(updated.name).toBe("Night shift")
    expect(updated.destinations).toEqual([{ kind: "email", address: "night@example.com" }])
    expect(updated.addToNewMonitors).toBe(true)
  })

  it("deletes a group, and monitors stop using it", async () => {
    const left = await run(Effect.gen(function*() {
      const service = yield* DeliveryGroupService
      const created = yield* service.create({ teamId: "t1", name: "On-call", emails: [], addToNewMonitors: false }, "admin")
      const shop = yield* monitor("t1", "Shop")
      yield* service.setMonitorGroups(shop.id, [created.id], "member")
      yield* service.delete(created.id, "admin")
      return yield* service.monitorGroups(shop.id, "member")
    }))
    expect(left).toEqual([])
  })

  it("lets anyone who can edit a monitor choose its groups, but not a viewer", async () => {
    const result = await run(Effect.gen(function*() {
      const service = yield* DeliveryGroupService
      const created = yield* service.create({ teamId: "t1", name: "On-call", emails: [], addToNewMonitors: false }, "admin")
      const shop = yield* monitor("t1", "Shop")
      yield* service.setMonitorGroups(shop.id, [created.id], "member")
      const chosen = yield* service.monitorGroups(shop.id, "viewer")
      const viewerError = yield* service.setMonitorGroups(shop.id, [], "viewer").pipe(Effect.flip)
      return { chosen, viewerError }
    }))
    expect(result.chosen).toHaveLength(1)
    expect(result.viewerError._tag).toBe("NotAuthorized")
  })

  it("won't link a monitor to another team's group, or a group to another team's monitor", async () => {
    const result = await run(Effect.gen(function*() {
      const service = yield* DeliveryGroupService
      const mine = yield* service.create({ teamId: "t1", name: "On-call", emails: [], addToNewMonitors: false }, "admin")
      const theirs = yield* service.create({ teamId: "t2", name: "Theirs", emails: [], addToNewMonitors: false }, "outsider")
      const shop = yield* monitor("t1", "Shop")
      const other = yield* monitor("t2", "Other")
      const foreignGroup = yield* service.setMonitorGroups(shop.id, [theirs.id], "owner").pipe(Effect.flip)
      const foreignMonitor = yield* service.setGroupMonitors(mine.id, [other.id], "owner").pipe(Effect.flip)
      return { foreignGroup, foreignMonitor }
    }))
    expect(result.foreignGroup._tag).toBe("ValidationError")
    expect(result.foreignMonitor._tag).toBe("ValidationError")
  })

  it("starts a new monitor on the groups marked 'Add to new monitors'", async () => {
    const chosen = await run(Effect.gen(function*() {
      const service = yield* DeliveryGroupService
      const everyone = yield* service.create({ teamId: "t1", name: "Everyone", emails: ["ops@example.com"], addToNewMonitors: true }, "admin")
      yield* service.create({ teamId: "t1", name: "Opt-in", emails: ["dev@example.com"], addToNewMonitors: false }, "admin")
      const shop = yield* monitor("t1", "Shop", "member")
      const used = yield* service.monitorGroups(shop.id, "member")
      return { used, everyone: everyone.id }
    }))
    expect(chosen.used.map((g) => g.id)).toEqual([chosen.everyone])
  })
})
