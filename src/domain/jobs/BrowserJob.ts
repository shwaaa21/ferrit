import type { DateTime } from "effect"

// Work for the browser workers (docs/auto-tests.md §7, J5): auto test runs,
// queued by the scheduler and by Run now, claimed by any worker, and handed
// back if a worker stops answering. Pure data and rules.

export type BrowserJobKind = "auto_test_run"
export type BrowserJobStatus = "queued" | "running" | "done" | "failed"

/** Run now goes before scheduled runs. */
export const PRIORITY_SCHEDULED = 0
export const PRIORITY_RUN_NOW = 10

/** A job whose worker stops renewing its lease is tried once more, then failed. */
export const MAX_JOB_ATTEMPTS = 2

export interface BrowserJob {
  readonly id: string
  readonly kind: BrowserJobKind
  readonly teamId: string
  readonly monitorId: string
  readonly priority: number
  readonly status: BrowserJobStatus
  /** Times it has been claimed. */
  readonly attempts: number
  readonly createdAt: DateTime.Utc
  readonly startedAt?: DateTime.Utc
  readonly finishedAt?: DateTime.Utc
  /** The worker that holds it, and until when, while running. */
  readonly workerId?: string
  readonly leaseUntil?: DateTime.Utc
  /** The check the run produced, when done. */
  readonly checkId?: string
  /** Why it failed, in plain English, when failed. */
  readonly error?: string
}

export interface ClaimLimits {
  /** Jobs to claim at most: the worker's free slots. */
  readonly max: number
  /** How long a claim lasts unless renewed. */
  readonly leaseMs: number
  /** Jobs one team may have running at once across all workers. */
  readonly perTeam: number
}

/** What happens to a running job whose lease ran out: tried again, or failed. */
export const afterLostLease = (attempts: number): "retry" | "fail" => (attempts < MAX_JOB_ATTEMPTS ? "retry" : "fail")

export const LOST_WORKER_MESSAGE = "The browser worker running it stopped responding."
