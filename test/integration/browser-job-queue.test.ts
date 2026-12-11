import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { DateTime, Effect, Layer } from "effect"
import { sql } from "drizzle-orm"
import { Team } from "../../src/domain/Team.ts"
import { makeMonitor } from "../../src/domain/Monitor.ts"
import { TeamRepository } from "../../src/application/TeamRepository.ts"
import { MonitorRepository } from "../../src/application/MonitorRepository.ts"
import { BrowserJobQueue } from "../../src/application/jobs/BrowserJobQueue.ts"
import { Db } from "../../src/adapters/persistence/drizzle/Db.ts"
import { attempt } from "../../src/adapters/persistence/drizzle/effect.ts"
import { users } from "../../src/adapters/persistence/drizzle/schema.ts"
import { DrizzleTeamRepositoryLayer } from "../../src/adapters/persistence/drizzle/DrizzleTeamRepository.ts"
import { DrizzleMonitorRepositoryLayer } from "../../src/adapters/persistence/drizzle/DrizzleMonitorRepository.ts"
import { DrizzleBrowserJobQueueLayer } from "../../src/adapters/persistence/drizzle/DrizzleBrowserJobQueue.ts"
import { browserJobQueueContract } from "../test-layers/browserJobQueueContract.ts"
import { loadTestEnv, requireTestEnv } from "./env.ts"

// The Postgres queue keeps the same rules as the in-memory one.

loadTestEnv()
const live = Layer.mergeAll(DrizzleTeamRepositoryLayer, DrizzleMonitorRepositoryLayer, DrizzleBrowserJobQueueLayer)
  .pipe(Layer.provideMerge(Db.layerConnectionString(requireTestEnv("DATABASE_URL"))))
const run = <A, E>(program: Effect.Effect<A, E, BrowserJobQueue | TeamRepository | MonitorRepository | Db>) =>
  Effect.runPromise(Effect.scoped(Effect.provide(program, live)) as Effect.Effect<A, E>)

const runId = Date.now().toString(36)
const NAMES = ["order", "dedupe", "perteam", "owner", "lease"]
const ids = (name: string) => ({ team: `t-q-${name}-${runId}`, monitor: (n: number) => `m-q-${name}-${n}-${runId}`, job: (n: number) => `j-q-${name}-${runId}-${n}` })

beforeAll(async () => {
  await run(Effect.gen(function*() {
    const db = yield* Db
    const now = DateTime.makeUnsafe(Date.UTC(2026, 11, 11))
    const userId = `u-q-${runId}`
    yield* attempt("user", () => db.insert(users).values({ id: userId, name: "q", email: `q-${runId}@example.test`, emailVerified: false, image: null, createdAt: new Date(), updatedAt: new Date() }))
    for (const name of NAMES) {
      const { team, monitor } = ids(name)
      yield* (yield* TeamRepository).create(new Team({ id: team, name, ownerId: userId, createdAt: now, updatedAt: now }))
      for (const n of [1, 2, 3]) {
        yield* (yield* MonitorRepository).create(yield* makeMonitor({
          id: monitor(n), teamId: team, createdByUserId: userId, name: `m${n}`, url: "https://shop.example.com",
          intervalMinutes: 5, timeoutMs: 10_000, paused: false, createdAt: now, updatedAt: now,
        }).pipe(Effect.orDie))
      }
    }
  }))
})

// Each test sees only its own jobs: the queue is global.
beforeEach(async () => {
  await run(Effect.gen(function*() {
    const db = yield* Db
    yield* attempt("reset", () => db.execute(sql`DELETE FROM browser_jobs`))
  }))
})

browserJobQueueContract({ run, ids })

describe("BrowserJobQueue (Postgres) under concurrency", () => {
  it("never gives one job to two workers claiming at the same moment", async () => {
    const { team, monitor } = ids("order")
    const { team: team2, monitor: monitor2 } = ids("perteam")
    const now = DateTime.makeUnsafe(Date.UTC(2026, 11, 11, 10))
    await run(Effect.gen(function*() {
      const queue = yield* BrowserJobQueue
      for (const n of [1, 2, 3]) {
        yield* queue.enqueue({ id: `c-${runId}-a${n}`, kind: "auto_test_run", teamId: team, monitorId: monitor(n), priority: 0 }, now)
        yield* queue.enqueue({ id: `c-${runId}-b${n}`, kind: "auto_test_run", teamId: team2, monitorId: monitor2(n), priority: 0 }, now)
      }
    }))
    const limits = { max: 2, leaseMs: 30_000, perTeam: 10 }
    const claims = await Promise.all(["w1", "w2", "w3", "w4"].map((worker) =>
      run(Effect.gen(function*() {
        return yield* (yield* BrowserJobQueue).claim(worker, now, limits)
      }))
    ))
    const claimedIds = claims.flat().map((job) => job.id)
    expect(claimedIds).toHaveLength(6)
    expect(new Set(claimedIds).size).toBe(6)
  })
})
