import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer, Option } from "effect"
import { Team } from "../../src/domain/Team.ts"
import { TeamMember } from "../../src/domain/TeamMember.ts"
import { makeMonitor } from "../../src/domain/Monitor.ts"
import { TeamRepository } from "../../src/application/TeamRepository.ts"
import { TeamMemberRepository } from "../../src/application/TeamMemberRepository.ts"
import { MonitorRepository } from "../../src/application/MonitorRepository.ts"
import { Sqlite } from "../../src/adapters/persistence/Sqlite.ts"
import { toIso } from "../../src/adapters/persistence/rows.ts"
import { SqliteTeamRepositoryLayer } from "../../src/adapters/persistence/SqliteTeamRepository.ts"
import { SqliteTeamMemberRepositoryLayer } from "../../src/adapters/persistence/SqliteTeamMemberRepository.ts"
import { SqliteMonitorRepositoryLayer } from "../../src/adapters/persistence/SqliteMonitorRepository.ts"

const ReposLive = Layer.mergeAll(
  SqliteTeamRepositoryLayer,
  SqliteTeamMemberRepositoryLayer,
  SqliteMonitorRepositoryLayer,
)

const TestLive = ReposLive.pipe(Layer.provideMerge(Sqlite.layerMemory()))

type Deps = TeamRepository | TeamMemberRepository | MonitorRepository | Sqlite

const run = <A, E>(program: Effect.Effect<A, E, Deps>): Promise<A> =>
  Effect.runPromise(Effect.scoped(Effect.provide(program, TestLive)) as Effect.Effect<A, E>)

const at = (iso: string): DateTime.Utc => DateTime.makeUnsafe(new Date(iso))

/** Auth now owns users; fixtures insert the bare FK rows directly. */
const fixtureUserTeam = (userId: string, email: string, teamId: string, teamName: string, now: DateTime.Utc) =>
  Effect.gen(function*() {
    const db = yield* Sqlite
    yield* db.run("INSERT INTO users (id, email, hashed_password, created_at) VALUES (?, ?, ?, ?)", [
      userId,
      email,
      "hashed:unused",
      toIso(now),
    ])
    yield* db.run("INSERT INTO teams (id, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", [
      teamId,
      teamName,
      userId,
      toIso(now),
      toIso(now),
    ])
  })

describe("SQLite repositories", () => {
  it("persists team, membership and monitor round-trip with headers_json", async () => {
    const result = await run(Effect.gen(function*() {
      const teams = yield* TeamRepository
      const members = yield* TeamMemberRepository
      const monitors = yield* MonitorRepository

      const now = at("2026-09-11T00:00:00.000Z")
      yield* fixtureUserTeam("u1", "gina@example.com", "t1", "gina@example.com's team", now)
      yield* members.create(new TeamMember({ teamId: "t1", userId: "u1", role: "owner", createdAt: now }))

      const monitor = yield* makeMonitor({
        id: "m1",
        teamId: "t1",
        createdByUserId: "u1",
        name: "Shop",
        url: "https://shop.example.com",
        intervalMinutes: 5,
        timeoutMs: 10000,
        headers: { Authorization: "Bearer x" },
        paused: false,
        createdAt: now,
        updatedAt: now,
      }).pipe(Effect.orDie)
      yield* monitors.create(monitor)

      const found = yield* monitors.findById("m1")
      const listed = yield* monitors.listByTeamId("t1")
      const counted = yield* monitors.countByTeamId("t1")
      const owned = yield* teams.findById("t1")
      return { found, listed, counted, owned }
    }))

    expect(Option.isSome(result.found)).toBe(true)
    if (Option.isSome(result.found)) {
      expect(result.found.value.name).toBe("Shop")
      expect(result.found.value.headers).toEqual({ Authorization: "Bearer x" })
    }
    expect(result.listed).toHaveLength(1)
    expect(result.counted).toBe(1)
    expect(Option.isSome(result.owned)).toBe(true)
  })

  it("hides soft-deleted monitors from list and count", async () => {
    const result = await run(Effect.gen(function*() {
      const monitors = yield* MonitorRepository
      const now = at("2026-09-11T00:00:00.000Z")
      yield* fixtureUserTeam("u9", "softdel@example.com", "t9", "Softdel team", now)
      const mk = (id: string) =>
        makeMonitor({
          id,
          teamId: "t9",
          createdByUserId: "u9",
          name: `Site ${id}`,
          url: "https://example.com",
          intervalMinutes: 5,
          timeoutMs: 10000,
          paused: false,
          createdAt: now,
          updatedAt: now,
        }).pipe(Effect.orDie)
      yield* monitors.create(yield* mk("d1"))
      yield* monitors.create(yield* mk("d2"))
      yield* monitors.softDelete("d1")
      const listed = yield* monitors.listByTeamId("t9")
      const counted = yield* monitors.countByTeamId("t9")
      return { listed, counted }
    }))

    expect(result.listed.map((m) => m.id)).toEqual(["d2"])
    expect(result.counted).toBe(1)
  })
})
