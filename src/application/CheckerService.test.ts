import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer, Schedule } from "effect"
import { Monitor } from "../domain/Monitor.ts"
import { makeMonitor } from "../domain/Monitor.ts"
import { AlertChannel } from "../domain/AlertChannel.ts"
import { AlertChannelRepository } from "./AlertChannelRepository.ts"
import { AlertNotificationRepository } from "./AlertNotificationRepository.ts"
import { AlertService } from "./AlertService.ts"
import { CheckRepository } from "./CheckRepository.ts"
import { CheckerService, formatCheckLog } from "./CheckerService.ts"
import { Clock } from "./Clock.ts"
import { makeFakeEmailService } from "../../test/test-layers/EmailServiceFake.ts"
import { makeFakeHttpChecker } from "../../test/test-layers/HttpCheckerFake.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"
import { PolicyService } from "./PolicyService.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"

const T0 = "2026-02-01T00:10:00Z"
const at = (iso: string) => DateTime.makeUnsafe(new Date(iso))

const makeFullLayer = (fake: ReturnType<typeof makeFakeHttpChecker>) => {
  const Base = Layer.mergeAll(
    MonitorRepository.layerInMemory,
    CheckRepository.layerInMemory,
    fake.layer,
    Clock.layerFixed(T0),
    IdGenerator.layerDeterministic,
  )
  return CheckerService.layerWithOptions({ retryDelayMs: 0 }).pipe(Layer.provideMerge(Base))
}

const seedDueMonitor = (
  id: string,
  overrides: Record<string, unknown> = {},
) =>
  Effect.gen(function*() {
    const repo = yield* MonitorRepository
    const createdAt = at("2026-02-01T00:00:00Z")
    const monitor = yield* makeMonitor({
      id,
      teamId: "team-1",
      createdByUserId: "u-1",
      name: id,
      url: "https://example.com/health",
      intervalMinutes: 5,
      timeoutMs: 10000,
      paused: false,
      createdAt,
      updatedAt: createdAt,
      ...overrides,
    })
    yield* repo.create(monitor)
    return monitor
  })

describe("CheckerService.tick", () => {
  it("checks due monitors and skips not-due", async () => {
    const fake = makeFakeHttpChecker()
    const FullLayer = makeFullLayer(fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("due-1")
        yield* seedDueMonitor("future-1", {
          lastCheckAt: at("2026-02-01T00:08:00Z"),
        })
        const svc = yield* CheckerService
        return yield* svc.tick()
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.checked).toBe(1)
    expect(fake.calls.map((c) => c.url)).toEqual(["https://example.com/health"])
  })

  it("persists CheckResult with latencyMs on success and forwards headers", async () => {
    const fake = makeFakeHttpChecker()
    fake.succeed(200, 87)
    const FullLayer = makeFullLayer(fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1", { headers: { Authorization: "Bearer x" } })
        const svc = yield* CheckerService
        yield* svc.tick()
        const checks = yield* CheckRepository
        return yield* checks.listRecent("m-1", 10)
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.length).toBe(1)
    expect(result[0]!.success).toBe(true)
    expect(result[0]!.statusCode).toBe(200)
    expect(result[0]!.latencyMs).toBe(87)
    expect(result[0]!.checkedAt).toEqual(at(T0))
    expect(fake.calls[0]!.headers).toEqual({ Authorization: "Bearer x" })
  })

  it("persists failure on 500 when expected 2xx", async () => {
    const fake = makeFakeHttpChecker()
    fake.succeed(500, 12)
    const FullLayer = makeFullLayer(fake)
    const results = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1")
        const svc = yield* CheckerService
        yield* svc.tick()
        const checks = yield* CheckRepository
        return yield* checks.listRecent("m-1", 10)
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(results.length).toBe(1)
    expect(results[0]!.success).toBe(false)
    expect(results[0]!.statusCode).toBe(500)
    expect(results[0]!.errorTag).toBe("StatusMismatch")
  })

  it("retries once on NetworkError then persists failure", async () => {
    const fake = makeFakeHttpChecker()
    fake.fail("NetworkError", "socket hang up")
    const FullLayer = makeFullLayer(fake)
    const results = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1")
        const svc = yield* CheckerService
        yield* svc.tick()
        const checks = yield* CheckRepository
        return yield* checks.listRecent("m-1", 10)
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(fake.calls.length).toBe(2)
    expect(results[0]!.success).toBe(false)
    expect(results[0]!.errorTag).toBe("NetworkError")
  })

  it("does not retry on Timeout", async () => {
    const fake = makeFakeHttpChecker()
    fake.fail("Timeout", "timed out")
    const FullLayer = makeFullLayer(fake)
    const results = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1")
        const svc = yield* CheckerService
        yield* svc.tick()
        const checks = yield* CheckRepository
        return yield* checks.listRecent("m-1", 10)
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(fake.calls.length).toBe(1)
    expect(results[0]!.success).toBe(false)
    expect(results[0]!.errorTag).toBe("Timeout")
  })

  it("updates monitor lastStatus and nextCheckAt after check (FakeClock, no real timers)", async () => {
    const fake = makeFakeHttpChecker()
    const FullLayer = makeFullLayer(fake)
    const monitor = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1")
        const svc = yield* CheckerService
        yield* svc.tick()
        const repos = yield* MonitorRepository
        const opt = yield* repos.findById("m-1")
        if (opt._tag === "None") {
          return yield* Effect.die(new Error("missing monitor"))
        }
        return opt.value
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(monitor.lastStatus).toBe("up")
    expect(monitor.lastCheckAt).toEqual(at(T0))
    expect(monitor.nextCheckAt).toEqual(at("2026-02-01T00:15:00Z"))
  })

  it("applies timeout via Effect Timeout when the checker hangs", async () => {
    const fake = makeFakeHttpChecker()
    fake.hang()
    const FullLayer = makeFullLayer(fake)
    const results = await Effect.runPromise(
      Effect.gen(function*() {
        const repos = yield* MonitorRepository
        const createdAt = at("2026-02-01T00:00:00Z")
        yield* repos.create(
          new Monitor({
            id: "hang-1",
            teamId: "team-1",
            createdByUserId: "u-1",
            name: "hang",
            url: "https://example.com/slow",
            intervalMinutes: 5,
            timeoutMs: 50,
            paused: false,
            nextCheckAt: at("2026-02-01T00:05:00Z"),
            createdAt,
            updatedAt: createdAt,
          }),
        )
        const svc = yield* CheckerService
        yield* svc.tick()
        const checks = yield* CheckRepository
        return yield* checks.listRecent("hang-1", 10)
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(results.length).toBe(1)
    expect(results[0]!.success).toBe(false)
    expect(results[0]!.errorTag).toBe("Timeout")
  })

  it("rejects SSRF urls with ValidationError instead of checking", async () => {
    const fake = makeFakeHttpChecker()
    const FullLayer = makeFullLayer(fake)
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("evil-1", { url: "http://localhost:3000/admin" })
        const svc = yield* CheckerService
        return yield* svc.checkOne("evil-1")
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("ValidationError", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
      ),
    )
    expect(caughtTag).toBe("ValidationError")
    expect(fake.calls.length).toBe(0)
  })

  it("is idempotent when tick runs twice concurrently", async () => {
    const fake = makeFakeHttpChecker()
    const FullLayer = makeFullLayer(fake)
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1")
        const svc = yield* CheckerService
        yield* Effect.all([svc.tick(), svc.tick()], { concurrency: 2 })
        const checks = yield* CheckRepository
        return yield* checks.listRecent("m-1", 10)
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(fake.calls.length).toBe(1)
  })

  it("purges check history older than the cutoff", async () => {
    const fake = makeFakeHttpChecker()
    const FullLayer = makeFullLayer(fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1")
        const svc = yield* CheckerService
        yield* svc.tick()
        const purged = yield* svc.purgeOldResults(at("2026-02-01T00:10:00Z"))
        const checks = yield* CheckRepository
        const remaining = yield* checks.listRecent("m-1", 10)
        const purgedLater = yield* svc.purgeOldResults(at("2026-02-02T00:00:00Z"))
        const remainingLater = yield* checks.listRecent("m-1", 10)
        return { purged, remaining, purgedLater, remainingLater }
      }).pipe(Effect.provide(FullLayer)),
    )
    // tick wrote a result at T0; cutoff == T0 keeps it (purge is strictly-before)
    expect(result.purged).toBe(0)
    expect(result.remaining.length).toBe(1)
    expect(result.purgedLater).toBe(1)
    expect(result.remainingLater.length).toBe(0)
  })
})

describe("formatCheckLog", () => {
  it("does not leak sensitive headers", () => {
    const line = formatCheckLog({
      monitorId: "m-1",
      url: "https://example.com",
      success: true,
      statusCode: 200,
      headers: { Authorization: "Bearer secret", "X-Custom": "visible" },
    })
    expect(line).toContain("[REDACTED]")
    expect(line).not.toContain("Bearer secret")
    expect(line).toContain("visible")
  })
})

describe("CheckerService alert integration", () => {
  const makeAlertingLayer = (
    httpFake: ReturnType<typeof makeFakeHttpChecker>,
    emailFake: ReturnType<typeof makeFakeEmailService>,
  ) => {
    const Base = Layer.mergeAll(
      MonitorRepository.layerInMemory,
      CheckRepository.layerInMemory,
      httpFake.layer,
      AlertChannelRepository.layerInMemory,
      AlertNotificationRepository.layerInMemory,
      TeamMemberRepository.layerInMemory,
      emailFake.layer,
      Clock.layerFixed(T0),
      IdGenerator.layerDeterministic,
    )
    const WithPolicy = PolicyService.layer.pipe(Layer.provideMerge(Base))
    const Alerts = AlertService.layerWithOptions({ retrySchedule: Schedule.recurs(2) }).pipe(
      Layer.provideMerge(WithPolicy),
    )
    return CheckerService.layerWithOptions({ retryDelayMs: 0 }).pipe(Layer.provideMerge(Alerts))
  }

  const seedChannel = (monitorId: string) =>
    Effect.gen(function*() {
      const repo = yield* AlertChannelRepository
      yield* repo.replaceAll(
        monitorId,
        [new AlertChannel({
          id: `channel-${monitorId}`,
          monitorId,
          email: "ops@example.com",
          createdAt: at("2026-02-01T00:00:00Z"),
        })],
      )
    })

  it("does not email on first failure", async () => {
    const httpFake = makeFakeHttpChecker()
    httpFake.fail("NetworkError", "socket hang up")
    const emailFake = makeFakeEmailService()
    const FullLayer = makeAlertingLayer(httpFake, emailFake)
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1", { lastStatus: "up" })
        yield* seedChannel("m-1")
        const svc = yield* CheckerService
        yield* svc.tick()
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(emailFake.calls.length).toBe(0)
  })

  it("emails down on second consecutive failure", async () => {
    const httpFake = makeFakeHttpChecker()
    httpFake.fail("NetworkError", "socket hang up")
    const emailFake = makeFakeEmailService()
    const FullLayer = makeAlertingLayer(httpFake, emailFake)
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1", { lastStatus: "down" })
        yield* seedChannel("m-1")
        const svc = yield* CheckerService
        yield* svc.tick()
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(emailFake.calls.length).toBe(1)
    expect(emailFake.delivered.length).toBe(1)
    expect(emailFake.calls[0]!.to).toEqual(["ops@example.com"])
    expect(emailFake.calls[0]!.subject).toContain("is down")
  })

  it("does not email when the monitor is paused", async () => {
    const httpFake = makeFakeHttpChecker()
    httpFake.fail("NetworkError", "socket hang up")
    const emailFake = makeFakeEmailService()
    const FullLayer = makeAlertingLayer(httpFake, emailFake)
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedDueMonitor("m-1", { lastStatus: "down", paused: true })
        yield* seedChannel("m-1")
        const svc = yield* CheckerService
        yield* svc.tick()
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(emailFake.calls.length).toBe(0)
  })
})
