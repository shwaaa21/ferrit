import { describe, expect, it } from "vitest"
import { DateTime, Deferred, Effect, Fiber, Layer, Option } from "effect"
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
import { GuestRunNotClaimable, RepositoryError } from "../../domain/errors.ts"
import { newGuestRun } from "../../domain/demo/GuestRun.ts"
import { GuestRunRepository } from "./GuestRunRepository.ts"
import { DemoBrowserRunner } from "./DemoBrowserRunner.ts"
import { RateLimiter } from "../RateLimiter.ts"
import {
  DEMO_ACTION_TIMEOUT_MS,
  DEMO_NAVIGATION_TIMEOUT_MS,
  DEMO_RUN_TIMEOUT_MS,
  DemoRunService,
} from "./DemoRunService.ts"
import { makeFakeBrowserRunner, passedResult, failedResult } from "../../../test/test-layers/FakeBrowserRunner.ts"

const now = DateTime.makeUnsafe(new Date("2026-12-11T10:00:00.000Z"))
const at = (iso: string): DateTime.Utc => DateTime.makeUnsafe(new Date(iso))
const script = '# Find a running shoe\nGo to https://shop.example.com\nClick "Search"'

const makeLayer = (
  runner = makeFakeBrowserRunner((parsed) => Effect.succeed(passedResult(parsed, 1200))),
  options: Parameters<typeof DemoRunService.layer>[0] = {},
  monitorRepository: Layer.Layer<MonitorRepository> = MonitorRepository.layerInMemory,
  guestRunRepository: Layer.Layer<GuestRunRepository> = GuestRunRepository.layerInMemory,
) => {
  const deps = Layer.mergeAll(
    monitorRepository,
    TeamRepository.layerInMemory,
    TeamMemberRepository.layerInMemory,
    guestRunRepository,
    Clock.layerFixed("2026-12-11T10:00:00.000Z"),
    IdGenerator.layerDeterministic,
    DemoBrowserRunner.fromRunner(runner.layer),
    RateLimiter.layerInMemory.pipe(Layer.provide(Clock.layerFixed("2026-12-11T10:00:00.000Z"))),
  )
  const provided = Layer.mergeAll(TeamServiceLive, PolicyService.layer).pipe(Layer.provideMerge(deps))
  const monitorService = MonitorService.layer.pipe(Layer.provideMerge(provided))
  return DemoRunService.layer(options).pipe(Layer.provideMerge(monitorService))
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
        const view = yield* demo.createRun({ script, visitorId: "visitor-1", clientKey: "203.0.113.7" })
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

  it("runs a guest script with tighter limits than a saved monitor", async () => {
    const runner = makeFakeBrowserRunner((parsed) => Effect.succeed(passedResult(parsed)))
    await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        return yield* demo.createRun({ script, visitorId: "visitor-1", clientKey: "203.0.113.7" })
      }).pipe(Effect.provide(makeLayer(runner))),
    )
    const options = runner.calls[0]?.options
    expect(options?.runTimeoutMs).toBe(DEMO_RUN_TIMEOUT_MS)
    expect(options?.actionTimeoutMs).toBe(DEMO_ACTION_TIMEOUT_MS)
    expect(options?.navigationTimeoutMs).toBe(DEMO_NAVIGATION_TIMEOUT_MS)
    expect(options?.blockPrivateNetwork).toBe(true)
  })

  it("turns visitors away with DemoBusy while every demo slot is in use, instead of queueing them", async () => {
    const { busy, firstStatus } = await Effect.runPromise(
      Effect.gen(function*() {
        const started = yield* Deferred.make<void>()
        const finish = yield* Deferred.make<void>()
        const runner = makeFakeBrowserRunner((parsed) =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(finish)),
            Effect.as(passedResult(parsed)),
          )
        )
        return yield* Effect.gen(function*() {
          const demo = yield* DemoRunService
          const first = yield* Effect.forkChild(demo.createRun({ script, visitorId: "visitor-1", clientKey: "203.0.113.7" }))
          yield* Deferred.await(started)
          const busy = yield* demo.createRun({ script, visitorId: "visitor-2", clientKey: "203.0.113.8" }).pipe(Effect.flip)
          yield* Deferred.succeed(finish, undefined)
          const firstView = yield* Fiber.join(first)
          return { busy, firstStatus: firstView.result.status }
        }).pipe(Effect.provide(makeLayer(runner, { maxConcurrentRuns: 1 })))
      }),
    )
    expect(busy._tag).toBe("DemoBusy")
    expect(firstStatus).toBe("passed")
  })

  it("fails with RunnerError when a run outlives the demo's time limit", async () => {
    const runner = makeFakeBrowserRunner(() => Effect.never)
    const error = await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        return yield* demo.createRun({ script, visitorId: "visitor-1", clientKey: "203.0.113.7" }).pipe(Effect.flip)
      }).pipe(Effect.provide(makeLayer(runner, { hardTimeoutMs: 10 }))),
    )
    expect(error._tag).toBe("RunnerError")
  })

  it("runs guest scripts on the demo's own runner, never the one saved monitors use", async () => {
    const monitorsRunner = makeFakeBrowserRunner((parsed) => Effect.succeed(passedResult(parsed)))
    const demoRunner = makeFakeBrowserRunner((parsed) => Effect.succeed(passedResult(parsed)))
    // Both are present, as on the server: the saved monitors' BrowserRunner and the demo's.
    const layer = makeLayer(demoRunner).pipe(Layer.provideMerge(monitorsRunner.layer))
    await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        return yield* demo.createRun({ script, visitorId: "visitor-1", clientKey: "203.0.113.7" })
      }).pipe(Effect.provide(layer)),
    )
    expect(demoRunner.calls).toHaveLength(1)
    expect(monitorsRunner.calls).toHaveLength(0)
  })

  it("limits runs per client address, saying when to try again, without affecting other addresses", async () => {
    const runner = makeFakeBrowserRunner((parsed) => Effect.succeed(passedResult(parsed)))
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        const run = (clientKey: string, visitorId: string) => demo.createRun({ script, visitorId, clientKey })
        yield* run("203.0.113.7", "visitor-1")
        // A new cookie doesn't buy a new allowance: the limit is per address.
        yield* run("203.0.113.7", "visitor-2")
        const limited = yield* run("203.0.113.7", "visitor-3").pipe(Effect.flip)
        const otherAddress = yield* run("198.51.100.4", "visitor-4")
        return { limited, otherAddress }
      }).pipe(Effect.provide(makeLayer(runner, { runsPerClientPerHour: 2 }))),
    )
    expect(result.limited._tag).toBe("DemoRateLimited")
    if (result.limited._tag !== "DemoRateLimited") throw new Error("expected DemoRateLimited")
    expect(result.limited.retryAfterSeconds).toBe(3600)
    expect(result.otherAddress.result.status).toBe("passed")
    expect(runner.calls).toHaveLength(3)
  })

  it("doesn't count a script that never reached the browser against the limit", async () => {
    const runner = makeFakeBrowserRunner((parsed) => Effect.succeed(passedResult(parsed)))
    const view = await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        yield* demo.createRun({ script: 'Click "Search"', visitorId: "visitor-1", clientKey: "203.0.113.7" }).pipe(Effect.flip)
        yield* demo.createRun({ script: 'Click "Search"', visitorId: "visitor-1", clientKey: "203.0.113.7" }).pipe(Effect.flip)
        return yield* demo.createRun({ script, visitorId: "visitor-1", clientKey: "203.0.113.7" })
      }).pipe(Effect.provide(makeLayer(runner, { runsPerClientPerHour: 1 }))),
    )
    expect(view.result.status).toBe("passed")
  })

  it("rejects a script with a parse error before opening a browser", async () => {
    const runner = makeFakeBrowserRunner((parsed) => Effect.succeed(passedResult(parsed)))
    const Layer_ = makeLayer(runner)
    const error = await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        return yield* demo.createRun({ script: 'Click "Search"', visitorId: "visitor-1", clientKey: "203.0.113.7" }).pipe(Effect.flip)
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
      RateLimiter.layerInMemory.pipe(Layer.provide(Clock.layerFixed("2026-12-11T10:00:00.000Z"))),
    )
    const provided = Layer.mergeAll(TeamServiceLive, PolicyService.layer).pipe(Layer.provideMerge(deps))
    const monitorService = MonitorService.layer.pipe(Layer.provideMerge(provided))
    const LayerWithoutRunner = DemoRunService.layer().pipe(Layer.provideMerge(monitorService))
    const error = await Effect.runPromise(
      Effect.gen(function*() {
        const demo = yield* DemoRunService
        return yield* demo.createRun({ script, visitorId: "visitor-1", clientKey: "203.0.113.7" }).pipe(Effect.flip)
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

  it("releases the claim when the request is interrupted before the monitor exists", async () => {
    // A monitor store that hangs on create, so the claim is interrupted mid-way.
    const creating = Deferred.makeUnsafe<void>()
    const hangingCreate = Layer.effect(
      MonitorRepository,
      Effect.gen(function*() {
        const inner = yield* MonitorRepository
        return MonitorRepository.of({
          ...inner,
          create: () => Deferred.succeed(creating, undefined).pipe(Effect.andThen(Effect.never)),
        })
      }),
    ).pipe(Layer.provide(MonitorRepository.layerInMemory))
    const claimedAt = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedTeam("team-1", "user-1")
        yield* seedRun()
        const runs = yield* GuestRunRepository
        const fiber = yield* Effect.forkChild(claim({ userId: "user-1", teamId: "team-1" }))
        yield* Deferred.await(creating)
        const claimedMidway = (yield* runs.findByClaimToken("claim-1")).pipe(Option.getOrThrow).claimedAt
        expect(claimedMidway).toBeDefined()
        yield* Fiber.interrupt(fiber)
        const stored = yield* runs.findByClaimToken("claim-1")
        return stored.pipe(Option.getOrThrow).claimedAt
      }).pipe(Effect.provide(makeLayer(undefined, {}, hangingCreate))),
    )
    expect(claimedAt).toBeUndefined()
  })

  it("returns the monitor when it was created but couldn't be linked back to the run", async () => {
    const failingAttach = Layer.effect(
      GuestRunRepository,
      Effect.gen(function*() {
        const inner = yield* GuestRunRepository
        return GuestRunRepository.of({
          ...inner,
          attachMonitor: () => Effect.fail(new RepositoryError({ operation: "attachMonitor", cause: "db blip" })),
        })
      }),
    ).pipe(Layer.provide(GuestRunRepository.layerInMemory))
    const monitor = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedTeam("team-1", "user-1")
        yield* seedRun()
        return yield* claim({ userId: "user-1", teamId: "team-1" })
      }).pipe(Effect.provide(makeLayer(undefined, {}, MonitorRepository.layerInMemory, failingAttach))),
    )
    expect(monitor.kind).toBe("auto_test")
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
