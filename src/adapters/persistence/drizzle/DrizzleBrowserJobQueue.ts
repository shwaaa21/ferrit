import { eq, sql } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { BrowserJobQueue } from "../../../application/jobs/BrowserJobQueue.ts"
import { LOST_WORKER_MESSAGE, MAX_JOB_ATTEMPTS, type BrowserJob, type BrowserJobKind, type BrowserJobStatus } from "../../../domain/jobs/BrowserJob.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { fromIso, toIso } from "./rows.ts"
import { browserJobs } from "./schema.ts"

// The browser job queue in Postgres. Claiming is one statement: pick queued
// jobs with FOR UPDATE SKIP LOCKED (so workers never take the same job and
// never wait on each other) and mark them running with a lease.

type Row = typeof browserJobs.$inferSelect

const toJob = (row: Row): BrowserJob => ({
  id: row.id,
  kind: row.kind as BrowserJobKind,
  teamId: row.teamId,
  monitorId: row.monitorId,
  priority: row.priority,
  status: row.status as BrowserJobStatus,
  attempts: row.attempts,
  createdAt: fromIso(row.createdAt),
  ...(row.startedAt === null ? {} : { startedAt: fromIso(row.startedAt) }),
  ...(row.finishedAt === null ? {} : { finishedAt: fromIso(row.finishedAt) }),
  ...(row.workerId === null ? {} : { workerId: row.workerId }),
  ...(row.leaseUntil === null ? {} : { leaseUntil: fromIso(row.leaseUntil) }),
  ...(row.checkId === null ? {} : { checkId: row.checkId }),
  ...(row.error === null ? {} : { error: row.error }),
})

/** Raw rows (snake_case) from db.execute, as Drizzle rows. */
const fromRaw = (raw: Record<string, unknown>): Row => ({
  id: raw["id"] as string,
  kind: raw["kind"] as string,
  teamId: raw["team_id"] as string,
  monitorId: raw["monitor_id"] as string,
  priority: Number(raw["priority"]),
  status: raw["status"] as string,
  attempts: Number(raw["attempts"]),
  createdAt: raw["created_at"] as string,
  startedAt: (raw["started_at"] as string | null) ?? null,
  finishedAt: (raw["finished_at"] as string | null) ?? null,
  workerId: (raw["worker_id"] as string | null) ?? null,
  leaseUntil: (raw["lease_until"] as string | null) ?? null,
  checkId: (raw["check_id"] as string | null) ?? null,
  error: (raw["error"] as string | null) ?? null,
})

export const DrizzleBrowserJobQueueLayer = Layer.effect(
  BrowserJobQueue,
  Effect.gen(function*() {
    const db = yield* Db
    const byId = (id: string) =>
      attempt("BrowserJobQueue.get", () => db.select().from(browserJobs).where(eq(browserJobs.id, id))).pipe(
        Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), toJob)),
      )

    return BrowserJobQueue.of({
      enqueue: (input, now) =>
        attempt("BrowserJobQueue.enqueue", async () => {
          // Insert, or keep the monitor's active job and raise its priority.
          const inserted = await db.execute(sql`
            INSERT INTO browser_jobs (id, kind, team_id, monitor_id, priority, status, attempts, created_at)
            VALUES (${input.id}, ${input.kind}, ${input.teamId}, ${input.monitorId}, ${input.priority}, 'queued', 0, ${toIso(now)})
            ON CONFLICT (monitor_id) WHERE status IN ('queued', 'running')
            DO UPDATE SET priority = GREATEST(browser_jobs.priority, EXCLUDED.priority)
            RETURNING *`)
          return toJob(fromRaw(inserted.rows[0] as Record<string, unknown>))
        }),
      claim: (workerId, now, limits) =>
        attempt("BrowserJobQueue.claim", async () => {
          // One at a time, so the per-team count includes jobs claimed a moment ago.
          const claimed: Array<BrowserJob> = []
          for (let i = 0; i < limits.max; i++) {
            const lease = new Date(now.epochMilliseconds + limits.leaseMs).toISOString()
            const result = await db.execute(sql`
              WITH running AS (
                SELECT team_id, count(*) AS n FROM browser_jobs WHERE status = 'running' GROUP BY team_id
              ), next AS (
                SELECT j.id FROM browser_jobs j LEFT JOIN running r ON r.team_id = j.team_id
                WHERE j.status = 'queued' AND COALESCE(r.n, 0) < ${limits.perTeam}
                ORDER BY j.priority DESC, j.created_at ASC
                LIMIT 1
                FOR UPDATE OF j SKIP LOCKED
              )
              UPDATE browser_jobs SET status = 'running', worker_id = ${workerId}, lease_until = ${lease},
                started_at = ${toIso(now)}, attempts = attempts + 1
              WHERE id IN (SELECT id FROM next)
              RETURNING *`)
            const row = result.rows[0] as Record<string, unknown> | undefined
            if (row === undefined) break
            claimed.push(toJob(fromRaw(row)))
          }
          return claimed
        }),
      renew: (jobId, workerId, leaseUntil) =>
        attempt("BrowserJobQueue.renew", () =>
          db.execute(sql`UPDATE browser_jobs SET lease_until = ${toIso(leaseUntil)} WHERE id = ${jobId} AND worker_id = ${workerId} AND status = 'running'`)).pipe(
            Effect.map((result) => (result.rowCount ?? 0) > 0),
          ),
      complete: (jobId, workerId, now, checkId) =>
        attempt("BrowserJobQueue.complete", () =>
          db.execute(sql`UPDATE browser_jobs SET status = 'done', finished_at = ${toIso(now)}, check_id = ${checkId}, worker_id = NULL, lease_until = NULL
            WHERE id = ${jobId} AND worker_id = ${workerId} AND status = 'running'`)).pipe(Effect.asVoid),
      fail: (jobId, workerId, now, error) =>
        attempt("BrowserJobQueue.fail", () =>
          db.execute(sql`UPDATE browser_jobs SET status = 'failed', finished_at = ${toIso(now)}, error = ${error.slice(0, 1000)}, worker_id = NULL, lease_until = NULL
            WHERE id = ${jobId} AND worker_id = ${workerId} AND status = 'running'`)).pipe(Effect.asVoid),
      release: (jobId, workerId) =>
        attempt("BrowserJobQueue.release", () =>
          db.execute(sql`UPDATE browser_jobs SET status = 'queued', attempts = GREATEST(attempts - 1, 0), started_at = NULL, worker_id = NULL, lease_until = NULL
            WHERE id = ${jobId} AND worker_id = ${workerId} AND status = 'running'`)).pipe(Effect.asVoid),
      reclaimExpired: (now) =>
        attempt("BrowserJobQueue.reclaimExpired", async () => {
          const result = await db.execute(sql`
            UPDATE browser_jobs SET
              status = CASE WHEN attempts < ${MAX_JOB_ATTEMPTS} THEN 'queued' ELSE 'failed' END,
              finished_at = CASE WHEN attempts < ${MAX_JOB_ATTEMPTS} THEN NULL ELSE ${toIso(now)} END,
              error = CASE WHEN attempts < ${MAX_JOB_ATTEMPTS} THEN NULL ELSE ${LOST_WORKER_MESSAGE} END,
              worker_id = NULL, lease_until = NULL
            WHERE status = 'running' AND lease_until < ${toIso(now)}`)
          return result.rowCount ?? 0
        }),
      get: byId,
      purgeFinished: (cutoff) =>
        attempt("BrowserJobQueue.purgeFinished", () =>
          db.execute(sql`DELETE FROM browser_jobs WHERE status IN ('done', 'failed') AND finished_at < ${toIso(cutoff)}`)).pipe(
            Effect.map((result) => result.rowCount ?? 0),
          ),
    })
  }),
)
