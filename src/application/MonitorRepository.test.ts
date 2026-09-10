import { describe, expect, it } from "vitest"
import { DateTime, Effect } from "effect"
import { makeMonitor } from "../domain/Monitor.ts"
import { MonitorRepository } from "./MonitorRepository.ts"

const TestLayer = MonitorRepository.layerInMemory

const sample = () => {
  const now = DateTime.makeUnsafe(new Date("2026-01-01T00:00:00Z"))
  return { now }
}

describe("MonitorRepository (InMemory)", () => {
  it("persists and finds by id, lists by team excluding soft-deleted", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* MonitorRepository
        const { now } = sample()
        const m1 = yield* makeMonitor({
          id: "m-1",
          teamId: "team-1",
          createdByUserId: "u-1",
          name: "A",
          url: "https://a.example.com",
          intervalMinutes: 5,
          timeoutMs: 10000,
          paused: false,
          createdAt: now,
          updatedAt: now,
        })
        const m2 = yield* makeMonitor({
          id: "m-2",
          teamId: "team-1",
          createdByUserId: "u-1",
          name: "B",
          url: "https://b.example.com",
          intervalMinutes: 5,
          timeoutMs: 10000,
          paused: false,
          createdAt: now,
          updatedAt: now,
        })
        yield* repo.create(m1)
        yield* repo.create(m2)
        yield* repo.softDelete("m-1")
        const found = yield* repo.findById("m-1")
        const list = yield* repo.listByTeamId("team-1")
        const count = yield* repo.countByTeamId("team-1")
        return { found, list, count }
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result.found._tag).toBe("Some")
    expect(result.list.map((m) => m.id)).toEqual(["m-2"])
    expect(result.count).toBe(1)
  })

  it("returns None for unknown id", async () => {
    const found = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* MonitorRepository
        return yield* repo.findById("missing")
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(found._tag).toBe("None")
  })

  it("lists due monitors across teams, excluding paused, deleted, and not-due", async () => {
    const due = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* MonitorRepository
        const now = DateTime.makeUnsafe(new Date("2026-01-01T00:10:00Z"))
        const mk = (
          id: string,
          teamId: string,
          overrides: Record<string, unknown> = {},
        ) =>
          makeMonitor({
            id,
            teamId,
            createdByUserId: "u-1",
            name: id,
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
            paused: false,
            createdAt: DateTime.makeUnsafe(new Date("2026-01-01T00:00:00Z")),
            updatedAt: DateTime.makeUnsafe(new Date("2026-01-01T00:00:00Z")),
            ...overrides,
          })
        // nextCheckAt = createdAt + 5min = 00:05 <= 00:10 → due (boundary covered below too)
        yield* repo.create(yield* mk("due-1", "team-1"))
        yield* repo.create(yield* mk("due-2", "team-2"))
        // not due: lastCheckAt 00:08 + 5min = 00:13 > 00:10
        yield* repo.create(
          yield* mk("future-1", "team-1", {
            lastCheckAt: DateTime.makeUnsafe(new Date("2026-01-01T00:08:00Z")),
          }),
        )
        yield* repo.create(yield* mk("paused-1", "team-1", { paused: true }))
        yield* repo.create(yield* mk("gone-1", "team-1"))
        yield* repo.softDelete("gone-1")
        return yield* repo.listDue(now)
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(due.map((m) => m.id).sort()).toEqual(["due-1", "due-2"])
  })

  it("treats nextCheckAt equal to now as due", async () => {
    const due = await Effect.runPromise(
      Effect.gen(function*() {
        const repo = yield* MonitorRepository
        // createdAt 00:05 + 5min interval → nextCheckAt exactly 00:10
        const createdAt = DateTime.makeUnsafe(new Date("2026-01-01T00:05:00Z"))
        const m = yield* makeMonitor({
          id: "edge-1",
          teamId: "team-1",
          createdByUserId: "u-1",
          name: "edge",
          url: "https://example.com",
          intervalMinutes: 5,
          timeoutMs: 10000,
          paused: false,
          createdAt,
          updatedAt: createdAt,
        })
        yield* repo.create(m)
        return yield* repo.listDue(DateTime.makeUnsafe(new Date("2026-01-01T00:10:00Z")))
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(due.map((m) => m.id)).toEqual(["edge-1"])
  })
})
