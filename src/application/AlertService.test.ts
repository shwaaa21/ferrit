import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer, Schedule } from "effect"
import { AlertChannel } from "../domain/AlertChannel.ts"
import { AlertNotification } from "../domain/AlertNotification.ts"
import { CheckResult } from "../domain/CheckResult.ts"
import { makeMonitor } from "../domain/Monitor.ts"
import { TeamMember } from "../domain/TeamMember.ts"
import { EmailError } from "../domain/errors.ts"
import { AlertChannelRepository } from "./AlertChannelRepository.ts"
import { AlertNotificationRepository } from "./AlertNotificationRepository.ts"
import { AlertService } from "./AlertService.ts"
import { Clock } from "./Clock.ts"
import { makeFakeEmailService } from "../../test/test-layers/EmailServiceFake.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"
import { PolicyService } from "./PolicyService.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"

const at = (iso: string) => DateTime.makeUnsafe(new Date(iso))
const NO_DELAY_RETRY = Schedule.recurs(2)

const makeFullLayer = (emailFake: ReturnType<typeof makeFakeEmailService>) => {
  const Base = Layer.mergeAll(
    MonitorRepository.layerInMemory,
    AlertChannelRepository.layerInMemory,
    AlertNotificationRepository.layerInMemory,
    TeamMemberRepository.layerInMemory,
    emailFake.layer,
    Clock.layerFixed("2026-02-01T00:00:00Z"),
    IdGenerator.layerDeterministic,
  )
  const WithPolicy = PolicyService.layer.pipe(Layer.provideMerge(Base))
  return AlertService.layerWithOptions({ retrySchedule: NO_DELAY_RETRY }).pipe(
    Layer.provideMerge(WithPolicy),
  )
}

const seedMonitor = (id: string, overrides: Record<string, unknown> = {}) =>
  Effect.gen(function*() {
    const repo = yield* MonitorRepository
    const createdAt = at("2026-02-01T00:00:00Z")
    const monitor = yield* makeMonitor({
      id,
      teamId: "team-1",
      createdByUserId: "u-1",
      name: "My Shop",
      url: "https://example.com",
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

const seedChannels = (monitorId: string, emails: ReadonlyArray<string>) =>
  Effect.gen(function*() {
    const repo = yield* AlertChannelRepository
    yield* repo.replaceAll(
      monitorId,
      emails.map((email, i) =>
        new AlertChannel({
          id: `channel-${i + 1}`,
          monitorId,
          email,
          createdAt: at("2026-02-01T00:00:00Z"),
        })
      ),
    )
  })

const seedNotification = (
  id: string,
  monitorId: string,
  kind: "down" | "recovery",
  status: "sent" | "failed" | "throttled",
  sentAt: string,
) =>
  Effect.gen(function*() {
    const repo = yield* AlertNotificationRepository
    yield* repo.create(
      new AlertNotification({
        id,
        monitorId,
        kind,
        recipient: "ops@example.com",
        status,
        sentAt: at(sentAt),
      }),
    )
  })

const seedMembership = (teamId: string, userId: string, role: "owner" | "admin" | "member" | "viewer") =>
  Effect.gen(function*() {
    const members = yield* TeamMemberRepository
    yield* members.create(new TeamMember({ teamId, userId, role, createdAt: at("2026-02-01T00:00:00Z") }))
  })

const failureResult = (monitorId: string, checkedAt: string) =>
  new CheckResult({
    id: "cr-1",
    monitorId,
    checkedAt: at(checkedAt),
    success: false,
    latencyMs: 120,
    errorTag: "NetworkError",
    errorMessage: "connection refused",
  })

const successResult = (monitorId: string, checkedAt: string) =>
  new CheckResult({
    id: "cr-2",
    monitorId,
    checkedAt: at(checkedAt),
    success: true,
    statusCode: 200,
    latencyMs: 40,
  })

describe("AlertService.updateRecipients", () => {
  it("persists deduplicated recipients for a member of the monitor's team", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    const channels = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMonitor("m-1")
        yield* seedMembership("team-1", "u-1", "member")
        const svc = yield* AlertService
        yield* svc.updateRecipients(
          { monitorId: "m-1", emails: ["ops@example.com", "oncall@example.com", "OPS@example.com"] },
          "u-1",
        )
        const repo = yield* AlertChannelRepository
        return yield* repo.listByMonitorId("m-1")
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(channels.map((c) => c.email).sort()).toEqual(["oncall@example.com", "ops@example.com"])
  })

  it("returns ValidationError when more than 5 recipients", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    let caught: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMonitor("m-1")
        yield* seedMembership("team-1", "u-1", "member")
        const svc = yield* AlertService
        return yield* svc.updateRecipients(
          {
            monitorId: "m-1",
            emails: ["a@example.com", "b@example.com", "c@example.com", "d@example.com", "e@example.com", "f@example.com"],
          },
          "u-1",
        )
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("ValidationError", (e) => {
          caught = e._tag
          return Effect.succeed(undefined as never)
        }),
        Effect.catch(() => Effect.succeed(undefined as never)),
      ),
    )
    expect(caught).toBe("ValidationError")
  })

  it("returns NotAuthorized when a viewer tries to modify alerts", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    let caught: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMonitor("m-1")
        yield* seedMembership("team-1", "u-viewer", "viewer")
        const svc = yield* AlertService
        return yield* svc.updateRecipients({ monitorId: "m-1", emails: ["ops@example.com"] }, "u-viewer")
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotAuthorized", (e) => {
          caught = e._tag
          return Effect.succeed(undefined as never)
        }),
        Effect.catch(() => Effect.succeed(undefined as never)),
      ),
    )
    expect(caught).toBe("NotAuthorized")
  })

  it("returns NotAuthorized for a cross-team attempt", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    let caught: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMonitor("m-1")
        yield* seedMembership("team-2", "u-other", "member")
        const svc = yield* AlertService
        return yield* svc.updateRecipients({ monitorId: "m-1", emails: ["ops@example.com"] }, "u-other")
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotAuthorized", (e) => {
          caught = e._tag
          return Effect.succeed(undefined as never)
        }),
        Effect.catch(() => Effect.succeed(undefined as never)),
      ),
    )
    expect(caught).toBe("NotAuthorized")
  })

  it("returns NotFound when the monitor does not exist", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    let caught: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-1", "member")
        const svc = yield* AlertService
        return yield* svc.updateRecipients({ monitorId: "missing", emails: ["ops@example.com"] }, "u-1")
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotFound", (e) => {
          caught = e._tag
          return Effect.succeed(undefined as never)
        }),
        Effect.catch(() => Effect.succeed(undefined as never)),
      ),
    )
    expect(caught).toBe("NotFound")
  })
})

describe("AlertService.evaluate — decision", () => {
  it("sends a down email to all recipients on the 2nd consecutive failure", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const monitor = yield* seedMonitor("m-1", { lastStatus: "down" })
        yield* seedChannels("m-1", ["ops@example.com", "oncall@example.com"])
        const svc = yield* AlertService
        return yield* svc.evaluate(monitor, failureResult("m-1", "2026-02-01T00:10:00Z"))
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.action).toBe("down")
    expect(Fake.delivered.length).toBe(2)
    const subjects = Fake.delivered.map((m) => m.subject)
    expect(subjects).toEqual(["[Ferrit] example.com is down", "[Ferrit] example.com is down"])
    const recipients = Fake.delivered.flatMap((m) => m.to)
    expect(recipients.sort()).toEqual(["oncall@example.com", "ops@example.com"])
    expect(Fake.delivered[0]!.body).toContain("My Shop")
  })

  it("does not send an email on the first failure", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const monitor = yield* seedMonitor("m-1", { lastStatus: "up" })
        yield* seedChannels("m-1", ["ops@example.com"])
        const svc = yield* AlertService
        return yield* svc.evaluate(monitor, failureResult("m-1", "2026-02-01T00:10:00Z"))
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.action).toBe("none")
    expect(Fake.calls.length).toBe(0)
  })

  it("sends a recovery email on success after down", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const monitor = yield* seedMonitor("m-1", { lastStatus: "down" })
        yield* seedChannels("m-1", ["ops@example.com"])
        const svc = yield* AlertService
        return yield* svc.evaluate(monitor, successResult("m-1", "2026-02-01T00:20:00Z"))
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.action).toBe("recovery")
    expect(Fake.delivered.length).toBe(1)
    expect(Fake.delivered[0]!.subject).toBe("[Ferrit] example.com is back up")
  })

  it("throttles a second down email within the cooldown window and records throttled", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const monitor = yield* seedMonitor("m-1", { lastStatus: "down" })
        yield* seedChannels("m-1", ["ops@example.com"])
        yield* seedNotification("n-1", "m-1", "down", "sent", "2026-02-01T00:05:00Z")
        const svc = yield* AlertService
        return yield* svc.evaluate(monitor, failureResult("m-1", "2026-02-01T00:10:00Z"))
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.action).toBe("throttled")
    expect(Fake.calls.length).toBe(0)
    expect(result.notifications.map((n) => n.status)).toEqual(["throttled"])
    expect(result.notifications[0]!.kind).toBe("down")
  })

  it("does not alert when the monitor is paused", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const monitor = yield* seedMonitor("m-1", { lastStatus: "down", paused: true })
        yield* seedChannels("m-1", ["ops@example.com"])
        const svc = yield* AlertService
        return yield* svc.evaluate(monitor, failureResult("m-1", "2026-02-01T00:10:00Z"))
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.action).toBe("none")
    expect(Fake.calls.length).toBe(0)
    expect(result.notifications.length).toBe(0)
  })

  it("does nothing when no recipients are configured", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const monitor = yield* seedMonitor("m-1", { lastStatus: "down" })
        const svc = yield* AlertService
        return yield* svc.evaluate(monitor, failureResult("m-1", "2026-02-01T00:10:00Z"))
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.action).toBe("none")
    expect(Fake.calls.length).toBe(0)
  })
})

describe("AlertService.evaluate — delivery retry", () => {
  it("retries EmailService up to 3 attempts on transient EmailError then succeeds", async () => {
    const Fake = makeFakeEmailService()
    Fake.failNTimes(2)
    const FullLayer = makeFullLayer(Fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const monitor = yield* seedMonitor("m-1", { lastStatus: "down" })
        yield* seedChannels("m-1", ["ops@example.com"])
        const svc = yield* AlertService
        return yield* svc.evaluate(monitor, failureResult("m-1", "2026-02-01T00:10:00Z"))
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(Fake.calls.length).toBe(3)
    expect(Fake.delivered.length).toBe(1)
    expect(result.notifications[0]!.status).toBe("sent")
  })

  it("returns EmailError after exhausting retries and records a failed notification", async () => {
    const Fake = makeFakeEmailService()
    Fake.failAlways()
    const FullLayer = makeFullLayer(Fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const monitor = yield* seedMonitor("m-1", { lastStatus: "down" })
        yield* seedChannels("m-1", ["ops@example.com"])
        const svc = yield* AlertService
        const outcome = yield* svc.evaluate(monitor, failureResult("m-1", "2026-02-01T00:10:00Z")).pipe(
          Effect.map((a) => ({ tag: "ok" as const, ...a })),
          Effect.catch(() => Effect.succeed({ tag: "err" as const })),
        )
        const repo = yield* AlertNotificationRepository
        const notifications = yield* repo.listByMonitorId("m-1", 10)
        return { outcome, notifications }
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.outcome.tag).toBe("err")
    expect(Fake.calls.length).toBe(3)
    expect(result.notifications[0]!.status).toBe("failed")
  })

  it("does not retry on a non-retryable EmailError", async () => {
    const Fake = makeFakeEmailService()
    Fake.failAlways(new EmailError({ kind: "ProviderError", message: "permanent", retryable: false }))
    const FullLayer = makeFullLayer(Fake)
    let caught: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const monitor = yield* seedMonitor("m-1", { lastStatus: "down" })
        yield* seedChannels("m-1", ["ops@example.com"])
        const svc = yield* AlertService
        return yield* svc.evaluate(monitor, failureResult("m-1", "2026-02-01T00:10:00Z"))
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("EmailError", (e) => {
          caught = e._tag
          return Effect.succeed(undefined as never)
        }),
        Effect.catch(() => Effect.succeed(undefined as never)),
      ),
    )
    expect(Fake.calls.length).toBe(1)
    expect(caught).toBe("EmailError")
  })
})

describe("AlertService.listHistory", () => {
  it("lists alert history for a monitor, newest first", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMonitor("m-1")
        yield* seedMembership("team-1", "u-1", "member")
        yield* seedNotification("n-1", "m-1", "down", "sent", "2026-02-01T00:05:00Z")
        yield* seedNotification("n-2", "m-1", "recovery", "sent", "2026-02-01T00:20:00Z")
        const svc = yield* AlertService
        return yield* svc.listHistory("m-1", "u-1", 10)
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.map((n) => n.id)).toEqual(["n-2", "n-1"])
  })

  it("returns NotFound when the monitor does not exist", async () => {
    const Fake = makeFakeEmailService()
    const FullLayer = makeFullLayer(Fake)
    let caught: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-1", "member")
        const svc = yield* AlertService
        return yield* svc.listHistory("missing", "u-1", 10)
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotFound", (e) => {
          caught = e._tag
          return Effect.succeed(undefined as never)
        }),
        Effect.catch(() => Effect.succeed(undefined as never)),
      ),
    )
    expect(caught).toBe("NotFound")
  })
})