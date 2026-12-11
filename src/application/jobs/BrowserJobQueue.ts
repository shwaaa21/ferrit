import { Context, DateTime, Effect, Layer, Option } from "effect"
import { afterLostLease, LOST_WORKER_MESSAGE, type BrowserJob, type BrowserJobKind, type ClaimLimits } from "../../domain/jobs/BrowserJob.ts"
import type { RepositoryError } from "../../domain/errors.ts"

// The queue between the scheduler (and Run now) and the browser workers. The
// Postgres adapter claims with FOR UPDATE SKIP LOCKED, so any number of workers
// can share it; this in-memory one has the same rules, for tests.

export interface EnqueueInput {
  readonly id: string
  readonly kind: BrowserJobKind
  readonly teamId: string
  readonly monitorId: string
  readonly priority: number
}

export class BrowserJobQueue extends Context.Service<BrowserJobQueue, {
  /**
   * Adds a job, unless the monitor already has one queued or running: then
   * that one is returned, raised to the higher priority. A monitor never runs
   * twice at once.
   */
  readonly enqueue: (input: EnqueueInput, now: DateTime.Utc) => Effect.Effect<BrowserJob, RepositoryError>
  /** Claims up to `limits.max` queued jobs, highest priority then oldest first, skipping teams at their limit. */
  readonly claim: (workerId: string, now: DateTime.Utc, limits: ClaimLimits) => Effect.Effect<ReadonlyArray<BrowserJob>, RepositoryError>
  /** Extends a claim. False when the job is no longer this worker's. */
  readonly renew: (jobId: string, workerId: string, leaseUntil: DateTime.Utc) => Effect.Effect<boolean, RepositoryError>
  readonly complete: (jobId: string, workerId: string, now: DateTime.Utc, checkId: string) => Effect.Effect<void, RepositoryError>
  readonly fail: (jobId: string, workerId: string, now: DateTime.Utc, error: string) => Effect.Effect<void, RepositoryError>
  /**
   * Hands a running job straight back to the queue, as if never claimed: the
   * worker is shutting down and couldn't finish it. Not counted as an attempt.
   */
  readonly release: (jobId: string, workerId: string) => Effect.Effect<void, RepositoryError>
  /** Running jobs whose lease ran out go back on the queue, or fail after too many attempts. Returns how many. */
  readonly reclaimExpired: (now: DateTime.Utc) => Effect.Effect<number, RepositoryError>
  readonly get: (jobId: string) => Effect.Effect<Option.Option<BrowserJob>, RepositoryError>
  /** Deletes done and failed jobs that finished before `cutoff`. Returns how many. */
  readonly purgeFinished: (cutoff: DateTime.Utc) => Effect.Effect<number, RepositoryError>
}>()("ferrit/BrowserJobQueue") {
  static readonly layerInMemory = Layer.effect(
    BrowserJobQueue,
    Effect.sync(() => {
      const jobs = new Map<string, BrowserJob>()
      const ms = (t: DateTime.Utc) => t.epochMilliseconds
      const put = (job: BrowserJob) => {
        jobs.set(job.id, job)
        return job
      }
      const owned = (jobId: string, workerId: string) => {
        const job = jobs.get(jobId)
        return job !== undefined && job.status === "running" && job.workerId === workerId ? job : undefined
      }
      const finished = (job: BrowserJob): BrowserJob => {
        const { workerId: _w, leaseUntil: _l, ...rest } = job
        return rest
      }
      return BrowserJobQueue.of({
        enqueue: (input, now) =>
          Effect.sync(() => {
            const active = [...jobs.values()].find((j) => j.monitorId === input.monitorId && (j.status === "queued" || j.status === "running"))
            if (active !== undefined) return put({ ...active, priority: Math.max(active.priority, input.priority) })
            return put({ ...input, status: "queued", attempts: 0, createdAt: now })
          }),
        claim: (workerId, now, limits) =>
          Effect.sync(() => {
            const running = new Map<string, number>()
            for (const job of jobs.values()) if (job.status === "running") running.set(job.teamId, (running.get(job.teamId) ?? 0) + 1)
            const queued = [...jobs.values()].filter((j) => j.status === "queued").sort((a, b) => b.priority - a.priority || ms(a.createdAt) - ms(b.createdAt))
            const claimed: Array<BrowserJob> = []
            for (const job of queued) {
              if (claimed.length >= limits.max) break
              if ((running.get(job.teamId) ?? 0) >= limits.perTeam) continue
              running.set(job.teamId, (running.get(job.teamId) ?? 0) + 1)
              claimed.push(put({ ...job, status: "running", attempts: job.attempts + 1, workerId, startedAt: now, leaseUntil: DateTime.add(now, { milliseconds: limits.leaseMs }) }))
            }
            return claimed
          }),
        renew: (jobId, workerId, leaseUntil) =>
          Effect.sync(() => {
            const job = owned(jobId, workerId)
            if (job === undefined) return false
            put({ ...job, leaseUntil })
            return true
          }),
        complete: (jobId, workerId, now, checkId) =>
          Effect.sync(() => {
            const job = owned(jobId, workerId)
            if (job !== undefined) put({ ...finished(job), status: "done", finishedAt: now, checkId })
          }),
        fail: (jobId, workerId, now, error) =>
          Effect.sync(() => {
            const job = owned(jobId, workerId)
            if (job !== undefined) put({ ...finished(job), status: "failed", finishedAt: now, error })
          }),
        release: (jobId, workerId) =>
          Effect.sync(() => {
            const job = owned(jobId, workerId)
            if (job === undefined) return
            const { startedAt: _s, ...rest } = finished(job)
            put({ ...rest, status: "queued", attempts: Math.max(0, job.attempts - 1) })
          }),
        reclaimExpired: (now) =>
          Effect.sync(() => {
            let count = 0
            for (const job of jobs.values()) {
              if (job.status !== "running" || job.leaseUntil === undefined || ms(job.leaseUntil) >= ms(now)) continue
              count++
              put(afterLostLease(job.attempts) === "retry"
                ? { ...finished(job), status: "queued" }
                : { ...finished(job), status: "failed", finishedAt: now, error: LOST_WORKER_MESSAGE })
            }
            return count
          }),
        get: (jobId) => Effect.succeed(Option.fromUndefinedOr(jobs.get(jobId))),
        purgeFinished: (cutoff) =>
          Effect.sync(() => {
            let removed = 0
            for (const [id, job] of jobs) {
              if ((job.status === "done" || job.status === "failed") && job.finishedAt !== undefined && ms(job.finishedAt) < ms(cutoff)) {
                jobs.delete(id)
                removed++
              }
            }
            return removed
          }),
      })
    }),
  )
}
