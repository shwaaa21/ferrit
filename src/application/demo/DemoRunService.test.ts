import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer, Option } from "effect"
import { Team } from "../../domain/Team.ts"
import { TeamMember } from "../../domain/TeamMember.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { MonitorRepository } from "../MonitorRepository.ts"
import { MonitorService } from "../MonitorService.ts"
import { PolicyService } from "../PolicyService.ts"
import { TeamRepository } from "../TeamRepository.ts"
import { TeamMemberRepository } from "../TeamMemberRepository.ts"
import { TeamServiceLive } from "../TeamService.ts"
import { GuestRunNotClaimable } from "../../domain/errors.ts"
import { newGuestRun } from "../../domain/demo/GuestRun.ts"
import { GuestRunRepository } from "./GuestRunRepository.ts"
import { DemoRunService } from "./DemoRunService.ts"
import { makeFakeBrowserRunner, passedResult, failedResult } from "../../../test/test-layers/FakeBrowserRunner.ts"

const now = DateTime.makeUnsafe(new Date("2026-12-11T10:00:00.000Z"))
const at = (iso: string): DateTime.Utc => DateTime.makeUnsafe(new Date(iso))
const script = '# Find a running shoe\nGo to https://shop.example.com\nClick "Search"'

const makeLayer = (runner = makeFakeBrowserRunner((parsed) => Effect.succeed(passedResult(parsed, 1200)))) => {
  const deps = Layer.mergeAll(
    MonitorRepository.layerInMemory,
    TeamRepository.layerInMemory,
    TeamMemberRepository.layerInMemory,
    GuestRunRepository.layerInMemory,
    Clock.layerFixed("2026-12-11T10:00:00.000Z"),
    IdGenerator.layerDeterministic,
    runner.layer,
  )
  const provided = Layer.mergeAll(TeamServiceLive, PolicyService.layer).pipe(Layer.provideMerge(deps))
  const monitorService = MonitorService.layer.pipe(Layer.provideMerge(provided))
  return DemoRunService.layer().pipe(Layer.provideMerge(monitorService))
}

const seedTeam = (teamId: string, userId: string) =>
  Effect.gen(function*() {
    const teams = yield* TeamRepository
    const members = yield* TeamMemberRepository
    yield* teams.create(new Team({ id: teamId, name: "Demo team", ownerId: userId, createdAt: now, updatedAt: now }))
    yield* members.create(new TeamMember({ teamId, userId, role: "owner", createdAt: now }))
  })

const seedRun = (overrides: Partial<Parameters<typeof newGuestRun>[0]> = {}) =>
  Effect.gen(function*() {
    const runs = yield* GuestRunRepository
    const run = newGuestRun({
      id: "run-1",
      visitorId: "visitor-1",
      claimToken: "claim-1",
      script,
      result: {
        status: "passed",
        durationMs: 1200,
        summary: "Passed in 1.2s",
        steps: [{ line: 1, title: "Find a running shoe", status: "passed", actions: [] }],
      },
      createdAt: now,
      expiresAt: at("2026-12-11T10:30:00.000Z"),
      ...overrides,
    })
    yield* runs.create(run)
    return run
  })

const expectNotClaimable = (error: unknown, reason: "expired" | "claimed" | "visitor") => {
  expect(error).toBeInstanceOf(GuestRunNotClaimable)
  if (!(error instanceof GuestRunNotClaimable)) throw new Error("expected GuestRunNotClaimable")
  expect(error.reason).toBe(reason)
}

const claim = (input: { token?: string; visitorId?: string; userId: string; teamId?: string }) =>
  Effect.gen(function*() {
    const demo = yield* DemoRunService
    return yield* demo.claim({
      token: input.token ?? "claim-1",
      visitorId: input.visitorId ?? "visitor-1",
      userId: input.userId,
      ...(input.teamId === undefined ? {} : { teamId: input.teamId }),
    })
  })

describe("DemoRunService.createRun", () => {
  it("runs the script on a real runner and keeps the run behind a single-use token", async () => {
    const runner = makeFakeBrowserRunner(() => Effect.succeed(failedResult(3, 'No element matches "Search"')))
    const Layer_ = makeLayer(runner)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        const view = yield* demo.createRun({ script, visitorId: "visitor-1" })
        const runs = yield* GuestRunRepository
        const stored = yield* runs.findByClaimToken(view.token)
        return { view, stored }
      }).pipe(Effect.provide(Layer_)),
    )
    expect(runner.calls).toHaveLength(1)
    expect(result.view.name).toBe("Find a running shoe")
    expect(result.view.result.status).toBe("failed")
    expect(result.view.expiresAt).toEqual(at("2026-12-11T10:30:00.000Z"))
    expect(Option.isSome(result.stored)).toBe(true)
    expect(result.stored.pipe(Option.getOrThrow).visitorId).toBe("visitor-1")
  })

  it("rejects a script with a parse error before opening a browser", async () => {
    const runner = makeFakeBrowserRunner((parsed) => Effect.succeed(passedResult(parsed)))
    const Layer_ = makeLayer(runner)
    const error = await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        return yield* demo.createRun({ script: 'Click "Search"', visitorId: "visitor-1" }).pipe(Effect.flip)
      }).pipe(Effect.provide(Layer_)),
    )
    expect(error._tag).toBe("ValidationError")
    expect(runner.calls).toHaveLength(0)
  })

  it("needs a browser runner", async () => {
    const deps = Layer.mergeAll(
      MonitorRepository.layerInMemory,
      TeamRepository.layerInMemory,
      TeamMemberRepository.layerInMemory,
      GuestRunRepository.layerInMemory,
      Clock.layerFixed("2026-12-11T10:00:00.000Z"),
      IdGenerator.layerDeterministic,
    )
    const provided = Layer.mergeAll(TeamServiceLive, PolicyService.layer).pipe(Layer.provideMerge(deps))
    const monitorService = MonitorService.layer.pipe(Layer.provideMerge(provided))
    const LayerWithoutRunner = DemoRunService.layer().pipe(Layer.provideMerge(monitorService))
    const error = await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        return yield* demo.createRun({ script, visitorId: "visitor-1" }).pipe(Effect.flip)
      }).pipe(Effect.provide(LayerWithoutRunner)),
    )
    expect(error._tag).toBe("ValidationError")
  })
})

describe("DemoRunService.claim", () => {
  it("creates an auto test monitor in the claiming team", async () => {
    const Layer_ = makeLayer()
    const { monitor, run } = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedTeam("team-1", "user-1")
        yield* seedRun()
        const monitor = yield* claim({ userId: "user-1", teamId: "team-1" })
        const runs = yield* GuestRunRepository
        const stored = yield* runs.findByClaimToken("claim-1")
        return { monitor, run: stored.pipe(Option.getOrThrow) }
      }).pipe(Effect.provide(Layer_)),
    )
    expect(monitor.kind).toBe("auto_test")
    expect(monitor.teamId).toBe("team-1")
    expect(monitor.name).toBe("Find a running shoe")
    expect(monitor.script).toBe(script)
    expect(run.claimedByUserId).toBe("user-1")
    expect(run.monitorId).toBe(monitor.id)
  })

  it("uses the claimant's first team when no team is given", async () => {
    const Layer_ = makeLayer()
    const monitor = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedTeam("team-1", "user-1")
        yield* seedRun()
        return yield* claim({ userId: "user-1" })
      }).pipe(Effect.provide(Layer_)),
    )
    expect(monitor.teamId).toBe("team-1")
  })

  it("fails for a different visitor and leaves the run claimable", async () => {
    const Layer_ = makeLayer()
    const { error, stillClaimable } = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedTeam("team-1", "user-1")
        yield* seedRun()
        const error = yield* claim({ userId: "user-1", visitorId: "someone-else", teamId: "team-1" }).pipe(Effect.flip)
        const runs = yield* GuestRunRepository
        const stored = yield* runs.findByClaimToken("claim-1")
        return { error, stillClaimable: stored.pipe(Option.getOrThrow).claimedAt === undefined }
      }).pipe(Effect.provide(Layer_)),
    )
    expectNotClaimable(error, "visitor")
    expect(stillClaimable).toBe(true)
  })

  it("refuses an expired run", async () => {
    const Layer_ = makeLayer()
    const error = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedTeam("team-1", "user-1")
        yield* seedRun({ expiresAt: at("2026-12-11T09:00:00.000Z") })
        return yield* claim({ userId: "user-1", teamId: "team-1" }).pipe(Effect.flip)
      }).pipe(Effect.provide(Layer_)),
    )
    expectNotClaimable(error, "expired")
  })

  it("claims only once, even with the same token", async () => {
    const Layer_ = makeLayer()
    const { first, second } = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedTeam("team-1", "user-1")
        yield* seedRun()
        const first = yield* claim({ userId: "user-1", teamId: "team-1" })
        const second = yield* claim({ userId: "user-1", teamId: "team-1" }).pipe(Effect.flip)
        return { first, second }
      }).pipe(Effect.provide(Layer_)),
    )
    expect(first.id).toBeDefined()
    expectNotClaimable(second, "claimed")
  })

  it("releases the claim when the monitor can't be created, so the run can be tried again", async () => {
    const Layer_ = makeLayer()
    const { error, claimedAt } = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedTeam("team-1", "user-1")
        yield* seedRun()
        // Someone else's team: the policy check fails after the run was claimed.
        yield* seedTeam("team-2", "user-2")
        const error = yield* claim({ userId: "user-1", teamId: "team-2" }).pipe(Effect.flip)
        const runs = yield* GuestRunRepository
        const stored = yield* runs.findByClaimToken("claim-1")
        return { error, claimedAt: stored.pipe(Option.getOrThrow).claimedAt }
      }).pipe(Effect.provide(Layer_)),
    )
    expect(error._tag).toBe("NotAuthorized")
    expect(claimedAt).toBeUndefined()
  })

  it("returns NotFound for an unknown token", async () => {
    const Layer_ = makeLayer()
    const error = await Effect.runPromise(
      Effect.gen(function*() {
        return yield* claim({ userId: "user-1", token: "nope", teamId: "team-1" }).pipe(Effect.flip)
      }).pipe(Effect.provide(Layer_)),
    )
    expect(error._tag).toBe("NotFound")
  })
})
