import { beforeAll, describe, expect, it } from "vitest"
import { DateTime, Effect, Layer, Option } from "effect"
import { eq } from "drizzle-orm"
import { GuestRun, newGuestRun } from "../../src/domain/demo/GuestRun.ts"
import { GuestRunRepository } from "../../src/application/demo/GuestRunRepository.ts"
import { Db } from "../../src/adapters/persistence/drizzle/Db.ts"
import { DrizzleGuestRunRepositoryLayer } from "../../src/adapters/persistence/drizzle/DrizzleGuestRunRepository.ts"
import { attempt } from "../../src/adapters/persistence/drizzle/effect.ts"
import { users } from "../../src/adapters/persistence/drizzle/schema.ts"
import { loadTestEnv, requireTestEnv } from "./env.ts"

loadTestEnv()
const DATABASE_URL = requireTestEnv("DATABASE_URL")

const TestLive = DrizzleGuestRunRepositoryLayer.pipe(
  Layer.provideMerge(Db.layerConnectionString(DATABASE_URL)),
)

type Deps = GuestRunRepository | Db

const run = <A, E>(program: Effect.Effect<A, E, Deps>): Promise<A> =>
  Effect.runPromise(Effect.scoped(Effect.provide(program, TestLive)) as Effect.Effect<A, E>)

const at = (iso: string): DateTime.Utc => DateTime.makeUnsafe(new Date(iso))
// A claim records who claimed the run, and that must be a real user row.
const runId = Date.now().toString(36)
const USER_1 = `u-gr-one-${runId}`
const USER_2 = `u-gr-two-${runId}`

beforeAll(async () => {
  await run(Effect.gen(function*() {
    const db = yield* Db
    for (const [id, name] of [[USER_1, "one"], [USER_2, "two"]] as const) {
      yield* attempt("guest run user", () =>
        db.insert(users).values({ id, name, email: `${id}@example.test`, emailVerified: false, image: null, createdAt: new Date(), updatedAt: new Date() }))
    }
  }))
})

const createdAt = at("2026-12-11T10:00:00.000Z")
const expiresAt = at("2026-12-11T10:30:00.000Z")

const guestRun = (suffix: string): GuestRun =>
  newGuestRun({
    id: `gr-${suffix}`,
    visitorId: `visitor-${suffix}`,
    claimToken: `token-${suffix}`,
    script: '# Find a running shoe\nGo to https://shop.example.com\nClick "Search"',
    result: {
      status: "failed",
      durationMs: 1200,
      summary: 'Failed at line 3 after 1.2s: No element matches "Search"',
      failedLine: 3,
      finalUrl: "https://shop.example.com/",
      steps: [{
        line: 2,
        title: "Find a running shoe",
        status: "failed",
        actions: [{ line: 3, description: 'Click "Search"', status: "failed", error: 'No element matches "Search"' }],
      }],
    },
    createdAt,
    expiresAt,
  })

describe("Drizzle guest_runs repository", () => {
  it("stores a run and finds it by its claim token", async () => {
    const suffix = `roundtrip-${Date.now().toString(36)}`
    const found = await run(Effect.gen(function*() {
      const runs = yield* GuestRunRepository
      yield* runs.create(guestRun(suffix))
      return yield* runs.findByClaimToken(`token-${suffix}`)
    }))
    expect(Option.isSome(found)).toBe(true)
    const stored = Option.getOrThrow(found)
    expect(stored.name).toBe("Find a running shoe")
    expect(stored.visitorId).toBe(`visitor-${suffix}`)
    expect(stored.result.status).toBe("failed")
    expect(stored.result.steps[0]?.actions[0]?.error).toBe('No element matches "Search"')
    expect(stored.expiresAt).toEqual(expiresAt)
    expect(stored.claimedAt).toBeUndefined()
  })

  it("claims a run exactly once, for its own visitor", async () => {
    const suffix = `claim-${Date.now().toString(36)}`
    const { wrongVisitor, first, second } = await run(Effect.gen(function*() {
      const runs = yield* GuestRunRepository
      yield* runs.create(guestRun(suffix))
      const wrongVisitor = yield* runs.claim({
        claimToken: `token-${suffix}`,
        visitorId: "someone-else",
        userId: USER_1,
        now: at("2026-12-11T10:10:00.000Z"),
      })
      const first = yield* runs.claim({
        claimToken: `token-${suffix}`,
        visitorId: `visitor-${suffix}`,
        userId: USER_1,
        now: at("2026-12-11T10:10:00.000Z"),
      })
      const second = yield* runs.claim({
        claimToken: `token-${suffix}`,
        visitorId: `visitor-${suffix}`,
        userId: USER_2,
        now: at("2026-12-11T10:11:00.000Z"),
      })
      return { wrongVisitor, first, second }
    }))
    expect(Option.isNone(wrongVisitor)).toBe(true)
    expect(Option.getOrThrow(first).claimedByUserId).toBe(USER_1)
    expect(Option.isNone(second)).toBe(true)
  })

  it("refuses an expired run and releases a claim that couldn't become a monitor", async () => {
    const suffix = `release-${Date.now().toString(36)}`
    const { expired, released } = await run(Effect.gen(function*() {
      const runs = yield* GuestRunRepository
      yield* runs.create(guestRun(suffix))
      const claimed = yield* runs.claim({
        claimToken: `token-${suffix}`,
        visitorId: `visitor-${suffix}`,
        userId: USER_1,
        now: at("2026-12-11T10:10:00.000Z"),
      })
      yield* runs.release(Option.getOrThrow(claimed).id)
      const afterRelease = Option.getOrThrow(yield* runs.findByClaimToken(`token-${suffix}`))
      const expired = yield* runs.claim({
        claimToken: `token-${suffix}`,
        visitorId: `visitor-${suffix}`,
        userId: USER_1,
        now: at("2026-12-11T10:31:00.000Z"),
      })
      return { expired, released: afterRelease }
    }))
    expect(released.claimedAt).toBeUndefined()
    expect(released.claimedByUserId).toBeUndefined()
    expect(Option.isNone(expired)).toBe(true)
  })

  it("deletes only runs past their claim window", async () => {
    const suffix = `cleanup-${Date.now().toString(36)}`
    const { removed, stillThere } = await run(Effect.gen(function*() {
      const runs = yield* GuestRunRepository
      yield* runs.create(guestRun(suffix))
      yield* runs.create(newGuestRun({
        id: `gr-live-${suffix}`,
        visitorId: `visitor-${suffix}`,
        claimToken: `token-live-${suffix}`,
        script: "Go to https://shop.example.com\nClick \"Search\"",
        result: { status: "passed", durationMs: 10, summary: "Passed in 0.0s", steps: [] },
        createdAt,
        expiresAt: at("2026-12-11T12:00:00.000Z"),
      }))
      const removed = yield* runs.deleteExpired(at("2026-12-11T11:00:00.000Z"))
      const stillThere = yield* runs.findByClaimToken(`token-live-${suffix}`)
      return { removed, stillThere }
    }))
    expect(removed).toBeGreaterThanOrEqual(1)
    expect(Option.isSome(stillThere)).toBe(true)
  })

  it("lets a user who claimed a run be deleted, keeping the run without them", async () => {
    const suffix = `delete-user-${Date.now().toString(36)}`
    const userId = `u-gr-gone-${suffix}`
    const stored = await run(Effect.gen(function*() {
      const db = yield* Db
      const runs = yield* GuestRunRepository
      yield* attempt("guest run user", () =>
        db.insert(users).values({ id: userId, name: "gone", email: `${userId}@example.test`, emailVerified: false, image: null, createdAt: new Date(), updatedAt: new Date() }))
      yield* runs.create(guestRun(suffix))
      yield* runs.claim({
        claimToken: `token-${suffix}`,
        visitorId: `visitor-${suffix}`,
        userId,
        now: at("2026-12-11T10:10:00.000Z"),
      })
      yield* attempt("delete user", () => db.delete(users).where(eq(users.id, userId)))
      return yield* runs.findByClaimToken(`token-${suffix}`)
    }))
    const after = Option.getOrThrow(stored)
    expect(after.claimedByUserId).toBeUndefined()
    expect(after.claimedAt).toBeDefined()
  })
})
