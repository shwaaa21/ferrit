import { beforeAll, describe, expect, it } from "vitest"
import { DateTime, Effect, Layer, Option } from "effect"
import { CheckResult } from "../../src/domain/CheckResult.ts"
import { Team } from "../../src/domain/Team.ts"
import { TeamMember } from "../../src/domain/TeamMember.ts"
import { makeMonitor } from "../../src/domain/Monitor.ts"
import { TeamRepository } from "../../src/application/TeamRepository.ts"
import { TeamMemberRepository } from "../../src/application/TeamMemberRepository.ts"
import { MonitorRepository } from "../../src/application/MonitorRepository.ts"
import { CheckRepository } from "../../src/application/CheckRepository.ts"
import { Db } from "../../src/adapters/persistence/drizzle/Db.ts"
import { attempt } from "../../src/adapters/persistence/drizzle/effect.ts"
import { users } from "../../src/adapters/persistence/drizzle/schema.ts"
import { DrizzleTeamRepositoryLayer } from "../../src/adapters/persistence/drizzle/DrizzleTeamRepository.ts"
import { DrizzleTeamMemberRepositoryLayer } from "../../src/adapters/persistence/drizzle/DrizzleTeamMemberRepository.ts"
import { DrizzleMonitorRepositoryLayer } from "../../src/adapters/persistence/drizzle/DrizzleMonitorRepository.ts"
import { DrizzleCheckRepositoryLayer } from "../../src/adapters/persistence/drizzle/DrizzleCheckRepository.ts"
import { loadTestEnv, requireTestEnv } from "./env.ts"

loadTestEnv()
const DATABASE_URL = requireTestEnv("DATABASE_URL")

const ReposLive = Layer.mergeAll(
  DrizzleTeamRepositoryLayer,
  DrizzleTeamMemberRepositoryLayer,
  DrizzleMonitorRepositoryLayer,
  DrizzleCheckRepositoryLayer,
)

const TestLive = ReposLive.pipe(Layer.provideMerge(Db.layerConnectionString(DATABASE_URL)))

type Deps = TeamRepository | TeamMemberRepository | MonitorRepository | CheckRepository | Db

const run = <A, E>(program: Effect.Effect<A, E, Deps>): Promise<A> =>
  Effect.runPromise(Effect.scoped(Effect.provide(program, TestLive)) as Effect.Effect<A, E>)

const at = (iso: string): DateTime.Utc => DateTime.makeUnsafe(new Date(iso))
const uid = (suffix: string): string => `pg-${suffix}-${Date.now().toString(36)}`

/** Auth owns users; fixtures insert the bare BetterAuth-shaped row directly. */
const fixtureUser = (userId: string, email: string) =>
  Effect.gen(function*() {
    const db = yield* Db
    const now = new Date()
    yield* attempt("fixtureUser", () =>
      db.insert(users).values({
        id: userId,
        name: email.split("@")[0] as string,
        email,
        emailVerified: false,
        image: null,
        createdAt: now,
        updatedAt: now,
      }))
  })

describe("Postgres repositories", () => {
  it("persists team, membership and monitor round-trip with headers", async () => {
    const suffix = uid("roundtrip")
    const result = await run(Effect.gen(function*() {
      const teams = yield* TeamRepository
      const members = yield* TeamMemberRepository
      const monitors = yield* MonitorRepository

      const now = at("2026-09-11T00:00:00.000Z")
      yield* fixtureUser(`u-${suffix}`, `pg-${suffix}@example.com`)
      yield* teams.create(
        new Team({ id: `t-${suffix}`, name: "PG team", ownerId: `u-${suffix}`, createdAt: now, updatedAt: now }),
      )
      yield* members.create(
        new TeamMember({ teamId: `t-${suffix}`, userId: `u-${suffix}`, role: "owner", createdAt: now }),
      )

      const monitor = yield* makeMonitor({
        id: `m-${suffix}`,
        teamId: `t-${suffix}`,
        createdByUserId: `u-${suffix}`,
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

      const found = yield* monitors.findById(`m-${suffix}`)
      const listed = yield* monitors.listByTeamId(`t-${suffix}`)
      const counted = yield* monitors.countByTeamId(`t-${suffix}`)
      return { found, listed, counted }
    }))

    expect(Option.isSome(result.found)).toBe(true)
    if (Option.isSome(result.found)) {
      expect(result.found.value.name).toBe("Shop")
      expect(result.found.value.headers).toEqual({ Authorization: "Bearer x" })
    }
    expect(result.listed).toHaveLength(1)
    expect(result.counted).toBe(1)
  })

  it("hides soft-deleted monitors from list and count", async () => {
    const suffix = uid("softdel")
    const result = await run(Effect.gen(function*() {
      const teams = yield* TeamRepository
      const monitors = yield* MonitorRepository
      const now = at("2026-09-11T00:00:00.000Z")
      yield* fixtureUser(`u-${suffix}`, `pg-del-${suffix}@example.com`)
      yield* teams.create(
        new Team({ id: `t-${suffix}`, name: "PG del team", ownerId: `u-${suffix}`, createdAt: now, updatedAt: now }),
      )
      const mk = (id: string) =>
        makeMonitor({
          id,
          teamId: `t-${suffix}`,
          createdByUserId: `u-${suffix}`,
          name: `Site ${id}`,
          url: "https://example.com",
          intervalMinutes: 5,
          timeoutMs: 10000,
          paused: false,
          createdAt: now,
          updatedAt: now,
        }).pipe(Effect.orDie)
      yield* monitors.create(yield* mk(`d1-${suffix}`))
      yield* monitors.create(yield* mk(`d2-${suffix}`))
      yield* monitors.softDelete(`d1-${suffix}`)
      const listed = yield* monitors.listByTeamId(`t-${suffix}`)
      const counted = yield* monitors.countByTeamId(`t-${suffix}`)
      return { listed, counted }
    }))

    expect(result.listed.map((m) => m.id)).toEqual([`d2-${suffix}`])
    expect(result.counted).toBe(1)
  })

  it("persists check results and lists recent newest-first with limit", async () => {
    const suffix = uid("checks")
    const result = await run(Effect.gen(function*() {
      const teams = yield* TeamRepository
      const monitors = yield* MonitorRepository
      const checks = yield* CheckRepository
      const now = at("2026-09-11T00:00:00.000Z")
      yield* fixtureUser(`u-${suffix}`, `pg-checks-${suffix}@example.com`)
      yield* teams.create(
        new Team({ id: `t-${suffix}`, name: "PG checks team", ownerId: `u-${suffix}`, createdAt: now, updatedAt: now }),
      )
      const monitor = yield* makeMonitor({
        id: `m-${suffix}`,
        teamId: `t-${suffix}`,
        createdByUserId: `u-${suffix}`,
        name: "Checked site",
        url: "https://example.com",
        intervalMinutes: 5,
        timeoutMs: 10000,
        paused: false,
        createdAt: now,
        updatedAt: now,
      }).pipe(Effect.orDie)
      yield* monitors.create(monitor)
      const sample = (id: string, checkedAtIso: string, success: boolean) =>
        new CheckResult({
          id,
          monitorId: `m-${suffix}`,
          checkedAt: at(checkedAtIso),
          success,
          statusCode: success ? 200 : 500,
          latencyMs: 120,
          ...(success ? {} : { errorTag: "StatusMismatch" as const, errorMessage: "Unexpected status 500" }),
        })
      yield* checks.insert(sample(`c1-${suffix}`, "2026-09-11T00:01:00.000Z", true))
      yield* checks.insert(sample(`c2-${suffix}`, "2026-09-11T00:02:00.000Z", false))
      yield* checks.insert(sample(`c3-${suffix}`, "2026-09-11T00:03:00.000Z", true))
      const recent = yield* checks.listRecent(`m-${suffix}`, 2)
      const purged = yield* checks.purgeBefore(at("2026-09-11T00:02:30.000Z"))
      const remaining = yield* checks.listRecent(`m-${suffix}`, 10)
      return { recent, purged, remaining }
    }))

    expect(result.recent.map((r) => r.id)).toEqual([`c3-${suffix}`, `c2-${suffix}`])
    expect(result.recent[0]?.success).toBe(true)
    expect(result.recent[1]?.statusCode).toBe(500)
    expect(result.purged).toBe(2)
    expect(result.remaining.map((r) => r.id)).toEqual([`c3-${suffix}`])
  })
})

beforeAll(() => {
  expect(DATABASE_URL).toMatch(/^postgres(ql)?:\/\//)
})
