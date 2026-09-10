import { describe, expect, it } from "vitest"
import { DateTime, Effect } from "effect"
import { AlertChannel } from "../domain/AlertChannel.ts"
import { AlertChannelRepository } from "./AlertChannelRepository.ts"

const TestLayer = AlertChannelRepository.layerInMemory
const at = (iso: string) => DateTime.makeUnsafe(new Date(iso))

const channel = (id: string, monitorId: string, email: string, createdAt: string) =>
  new AlertChannel({ id, monitorId, email, createdAt: at(createdAt) })

describe("AlertChannelRepository (InMemory)", () => {
  it("replaceAll replaces all channels for a monitor and persists the new set", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* AlertChannelRepository
        yield* repo.replaceAll("m-1", [
          channel("c-1", "m-1", "old@example.com", "2026-01-01T00:00:00Z"),
        ])
        yield* repo.replaceAll("m-1", [
          channel("c-2", "m-1", "ops@example.com", "2026-01-01T00:10:00Z"),
          channel("c-3", "m-1", "oncall@example.com", "2026-01-01T00:10:00Z"),
        ])
        const list = yield* repo.listByMonitorId("m-1")
        return list
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result.map((c) => c.email).sort()).toEqual([
      "oncall@example.com",
      "ops@example.com",
    ])
  })

  it("listByMonitorId is scoped to a single monitor", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* AlertChannelRepository
        yield* repo.replaceAll("m-1", [
          channel("c-1", "m-1", "a@example.com", "2026-01-01T00:00:00Z"),
        ])
        yield* repo.replaceAll("m-2", [
          channel("c-2", "m-2", "b@example.com", "2026-01-01T00:00:00Z"),
        ])
        const other = yield* repo.listByMonitorId("m-9")
        const mine = yield* repo.listByMonitorId("m-1")
        return { other, mine }
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result.other).toEqual([])
    expect(result.mine.map((c) => c.email)).toEqual(["a@example.com"])
  })
})