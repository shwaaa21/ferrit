import { describe, expect, it } from "vitest"
import { DateTime, Effect } from "effect"
import { AlertNotification } from "../domain/AlertNotification.ts"
import { AlertNotificationRepository } from "./AlertNotificationRepository.ts"

const TestLayer = AlertNotificationRepository.layerInMemory
const at = (iso: string) => DateTime.makeUnsafe(new Date(iso))

const notif = (
  id: string,
  monitorId: string,
  kind: "down" | "recovery",
  status: "sent" | "failed" | "throttled",
  sentAt: string,
  recipient = "ops@example.com",
) => new AlertNotification({
  id,
  monitorId,
  kind,
  recipient,
  status,
  sentAt: at(sentAt),
})

describe("AlertNotificationRepository (InMemory)", () => {
  it("lists notifications for a monitor, newest first", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* AlertNotificationRepository
        yield* repo.create(notif("n-1", "m-1", "down", "sent", "2026-01-01T00:05:00Z"))
        yield* repo.create(notif("n-2", "m-1", "recovery", "sent", "2026-01-01T00:10:00Z"))
        yield* repo.create(notif("n-3", "m-2", "down", "sent", "2026-01-01T00:20:00Z"))
        const list = yield* repo.listByMonitorId("m-1", 10)
        return list.map((n) => n.id)
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result).toEqual(["n-2", "n-1"])
  })

  it("respects the limit", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* AlertNotificationRepository
        yield* repo.create(notif("n-1", "m-1", "down", "sent", "2026-01-01T00:05:00Z"))
        yield* repo.create(notif("n-2", "m-1", "down", "sent", "2026-01-01T00:10:00Z"))
        const list = yield* repo.listByMonitorId("m-1", 1)
        return list.map((n) => n.id)
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result).toEqual(["n-2"])
  })

  it("findLastDownSent returns the latest down notification with status sent", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* AlertNotificationRepository
        yield* repo.create(notif("n-1", "m-1", "down", "throttled", "2026-01-01T00:11:00Z"))
        yield* repo.create(notif("n-2", "m-1", "down", "sent", "2026-01-01T00:05:00Z"))
        yield* repo.create(notif("n-3", "m-1", "down", "failed", "2026-01-01T00:08:00Z"))
        yield* repo.create(notif("n-4", "m-1", "recovery", "sent", "2026-01-01T00:20:00Z"))
        return yield* repo.findLastDownSent("m-1")
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result._tag).toBe("Some")
    if (result._tag === "Some") {
      expect(result.value.id).toBe("n-2")
    }
  })

  it("findLastDownSent returns None when no down email was sent", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* AlertNotificationRepository
        yield* repo.create(notif("n-1", "m-1", "recovery", "sent", "2026-01-01T00:20:00Z"))
        return yield* repo.findLastDownSent("m-1")
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result._tag).toBe("None")
  })
})