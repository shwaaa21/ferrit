import { DateTime, Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { BrowserJobQueue } from "../../src/application/jobs/BrowserJobQueue.ts"
import { LOST_WORKER_MESSAGE, PRIORITY_RUN_NOW, PRIORITY_SCHEDULED } from "../../src/domain/jobs/BrowserJob.ts"

// The rules every BrowserJobQueue keeps, run against the in-memory queue (unit
// tests) and the Postgres one (integration tests). `run` provides the queue;
// `setup` creates the teams and monitors the jobs point at, when the store needs them.

export interface QueueHarness {
  readonly run: <A, E>(program: Effect.Effect<A, E, BrowserJobQueue>) => Promise<A>
  /** Ids unique to this test run, so a shared database doesn't mix tests. */
  readonly ids: (name: string) => { readonly team: string; readonly monitor: (n: number) => string; readonly job: (n: number) => string }
}

const at = (seconds: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, 11, 10, 0, seconds))
const limits = { max: 5, leaseMs: 30_000, perTeam: 5 }

export const browserJobQueueContract = (harness: QueueHarness) => {
  const { run } = harness

  describe("BrowserJobQueue contract", () => {
    it("claims the highest priority first, then the oldest, and never twice", async () => {
      const ids = harness.ids("order")
      const claimed = await run(Effect.gen(function*() {
        const queue = yield* BrowserJobQueue
        yield* queue.enqueue({ id: ids.job(1), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(1), priority: PRIORITY_SCHEDULED }, at(0))
        yield* queue.enqueue({ id: ids.job(2), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(2), priority: PRIORITY_SCHEDULED }, at(1))
        yield* queue.enqueue({ id: ids.job(3), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(3), priority: PRIORITY_RUN_NOW }, at(2))
        const first = yield* queue.claim("w1", at(3), { ...limits, max: 2 })
        const second = yield* queue.claim("w2", at(3), limits)
        const third = yield* queue.claim("w3", at(3), limits)
        return { first, second, third }
      }))
      const mine = (jobs: ReadonlyArray<{ readonly id: string }>) => jobs.map((j) => j.id).filter((id) => id.startsWith(ids.job(0).slice(0, -1)))
      expect(mine(claimed.first)).toEqual([ids.job(3), ids.job(1)])
      expect(mine(claimed.second)).toEqual([ids.job(2)])
      expect(mine(claimed.third)).toEqual([])
      expect(claimed.first[0]).toMatchObject({ status: "running", attempts: 1, workerId: "w1" })
    })

    it("keeps one active job per monitor, raising its priority for Run now", async () => {
      const ids = harness.ids("dedupe")
      const result = await run(Effect.gen(function*() {
        const queue = yield* BrowserJobQueue
        const a = yield* queue.enqueue({ id: ids.job(1), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(1), priority: PRIORITY_SCHEDULED }, at(0))
        const b = yield* queue.enqueue({ id: ids.job(2), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(1), priority: PRIORITY_RUN_NOW }, at(1))
        const [claimed] = yield* queue.claim("w1", at(2), limits)
        const whileRunning = yield* queue.enqueue({ id: ids.job(3), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(1), priority: PRIORITY_SCHEDULED }, at(3))
        yield* queue.complete(ids.job(1), "w1", at(4), "check-1")
        const after = yield* queue.enqueue({ id: ids.job(4), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(1), priority: PRIORITY_SCHEDULED }, at(5))
        return { a, b, claimed, whileRunning, after, done: yield* queue.get(ids.job(1)) }
      }))
      expect(result.b).toMatchObject({ id: ids.job(1), priority: PRIORITY_RUN_NOW })
      expect(result.claimed?.id).toBe(ids.job(1))
      expect(result.whileRunning.id).toBe(ids.job(1))
      expect(result.after).toMatchObject({ id: ids.job(4), status: "queued" })
      expect(Option.getOrThrow(result.done)).toMatchObject({ status: "done", checkId: "check-1" })
    })

    it("limits how many jobs one team runs at once", async () => {
      const ids = harness.ids("perteam")
      const claimed = await run(Effect.gen(function*() {
        const queue = yield* BrowserJobQueue
        for (const n of [1, 2, 3]) {
          yield* queue.enqueue({ id: ids.job(n), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(n), priority: PRIORITY_SCHEDULED }, at(n))
        }
        const first = yield* queue.claim("w1", at(4), { ...limits, perTeam: 2 })
        const blocked = yield* queue.claim("w2", at(4), { ...limits, perTeam: 2 })
        yield* queue.complete(ids.job(1), "w1", at(5), "c1")
        const next = yield* queue.claim("w2", at(6), { ...limits, perTeam: 2 })
        return { first, blocked, next }
      }))
      const mine = (jobs: ReadonlyArray<{ readonly teamId: string; readonly id: string }>) => jobs.filter((j) => j.teamId === ids.team).map((j) => j.id)
      expect(mine(claimed.first)).toEqual([ids.job(1), ids.job(2)])
      expect(mine(claimed.blocked)).toEqual([])
      expect(mine(claimed.next)).toEqual([ids.job(3)])
    })

    it("only lets the claiming worker renew or finish a job", async () => {
      const ids = harness.ids("owner")
      const result = await run(Effect.gen(function*() {
        const queue = yield* BrowserJobQueue
        yield* queue.enqueue({ id: ids.job(1), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(1), priority: 0 }, at(0))
        yield* queue.claim("w1", at(1), limits)
        const byOther = yield* queue.renew(ids.job(1), "w2", at(100))
        yield* queue.complete(ids.job(1), "w2", at(2), "nope")
        const stillRunning = yield* queue.get(ids.job(1))
        const byOwner = yield* queue.renew(ids.job(1), "w1", at(100))
        yield* queue.fail(ids.job(1), "w1", at(3), "The runner crashed.")
        return { byOther, stillRunning, byOwner, failed: yield* queue.get(ids.job(1)) }
      }))
      expect(result.byOther).toBe(false)
      expect(Option.getOrThrow(result.stillRunning).status).toBe("running")
      expect(result.byOwner).toBe(true)
      expect(Option.getOrThrow(result.failed)).toMatchObject({ status: "failed", error: "The runner crashed." })
    })

    it("takes a released job back at once, without counting the attempt, for any worker", async () => {
      const ids = harness.ids("lease")
      const result = await run(Effect.gen(function*() {
        const queue = yield* BrowserJobQueue
        yield* queue.enqueue({ id: ids.job(5), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(2), priority: 0 }, at(0))
        yield* queue.claim("w1", at(1), limits)
        yield* queue.release(ids.job(5), "w2")
        const notTheirs = yield* queue.get(ids.job(5))
        yield* queue.release(ids.job(5), "w1")
        const released = yield* queue.get(ids.job(5))
        const reclaimed = yield* queue.claim("w2", at(2), limits)
        return { notTheirs, released, reclaimed }
      }))
      expect(Option.getOrThrow(result.notTheirs).status).toBe("running")
      expect(Option.getOrThrow(result.released)).toMatchObject({ status: "queued", attempts: 0 })
      expect(result.reclaimed.map((j) => j.id)).toContain(ids.job(5))
    })

    it("purges finished jobs older than a cutoff, never queued or running ones", async () => {
      const ids = harness.ids("owner")
      const result = await run(Effect.gen(function*() {
        const queue = yield* BrowserJobQueue
        yield* queue.enqueue({ id: ids.job(7), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(1), priority: 0 }, at(0))
        yield* queue.claim("w1", at(1), limits)
        yield* queue.complete(ids.job(7), "w1", at(2), "c7")
        yield* queue.enqueue({ id: ids.job(8), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(2), priority: 0 }, at(3))
        const purged = yield* queue.purgeFinished(at(10))
        return { purged, done: yield* queue.get(ids.job(7)), queued: yield* queue.get(ids.job(8)) }
      }))
      expect(result.purged).toBeGreaterThanOrEqual(1)
      expect(Option.isNone(result.done)).toBe(true)
      expect(Option.isSome(result.queued)).toBe(true)
    })

    it("hands back a job whose worker stopped renewing, once, then fails it", async () => {
      const ids = harness.ids("lease")
      const result = await run(Effect.gen(function*() {
        const queue = yield* BrowserJobQueue
        yield* queue.enqueue({ id: ids.job(1), kind: "auto_test_run", teamId: ids.team, monitorId: ids.monitor(1), priority: 0 }, at(0))
        yield* queue.claim("w1", at(1), { ...limits, leaseMs: 10_000 })
        yield* queue.reclaimExpired(at(5))
        const notYet = yield* queue.get(ids.job(1))
        yield* queue.reclaimExpired(at(12))
        const requeued = yield* queue.get(ids.job(1))
        yield* queue.claim("w2", at(13), { ...limits, leaseMs: 10_000 })
        yield* queue.reclaimExpired(at(30))
        return { notYet, requeued, failed: yield* queue.get(ids.job(1)) }
      }))
      expect(Option.getOrThrow(result.notYet).status).toBe("running")
      expect(Option.getOrThrow(result.requeued)).toMatchObject({ status: "queued", attempts: 1 })
      expect(Option.getOrThrow(result.failed)).toMatchObject({ status: "failed", attempts: 2, error: LOST_WORKER_MESSAGE })
    })
  })
}
