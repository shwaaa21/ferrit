import { Cause, Context, DateTime, Deferred, Effect, Fiber, Layer, Option, Ref } from "effect"
import type { BrowserJob } from "../../domain/jobs/BrowserJob.ts"
import { BrowserRunner } from "../autotest/BrowserRunner.ts"
import { CheckerService } from "../CheckerService.ts"
import { Clock } from "../Clock.ts"
import { BrowserJobQueue } from "./BrowserJobQueue.ts"
import { DEFAULT_THRESHOLDS, pressureOf, ResourceMonitor, type MemoryPressure, type MemoryReading, type PressureThresholds } from "./ResourceMonitor.ts"

// A browser worker (J5): claims auto test runs from the queue, runs them with
// this process's browser runner, and reports back. Any number of workers can
// share one queue.
//
// Guards, so one bad run or a slow leak can't take the worker down:
// - every job has a hard deadline; past it the run is stopped, the job fails,
//   and the browsers are replaced in case one has hung;
// - the claim is renewed while a run lasts, and if it's lost (another worker
//   took the job over) the run is stopped, so a test never runs twice;
// - near its memory limit the worker takes no new runs, and closer still it
//   replaces its browsers to give back what they've built up;
// - on shutdown it stops claiming, lets runs finish for a while, then hands
//   whatever is left straight back to the queue for another worker.

export interface WorkerOptions {
  /** Names this worker in the queue and in logs. Unique per process. */
  readonly workerId: string
  /** Runs at once on this worker: its browser slots. */
  readonly maxConcurrent: number
  /** Runs one team may have going at once, across all workers. Default 2. */
  readonly perTeam?: number
  /** How long a claim lasts unless renewed. Default 90 seconds. */
  readonly leaseMs?: number
  /** How often to look for work when idle. Default 1 second. */
  readonly pollMs?: number
  /**
   * The most a job may take, run and alert triage included (a run's own limit
   * is 5 minutes at most, and triage can wait 2 more). Default 10 minutes.
   */
  readonly jobTimeoutMs?: number
  /** Memory shares at which to stop claiming and to replace the browsers. */
  readonly memory?: Partial<PressureThresholds>
}

export interface WorkerHealth {
  /** Polling normally and not shutting down. */
  readonly ok: boolean
  readonly stopping: boolean
  readonly running: number
  readonly lastPollAt?: string
  readonly memory?: MemoryReading & { readonly pressure: MemoryPressure }
}

export const JOB_TIMEOUT_MESSAGE = (limitMs: number) => {
  const limit = limitMs >= 120_000 ? `${Math.round(limitMs / 60_000)} minutes` : `${Math.max(1, Math.round(limitMs / 1000))} seconds`
  return `The run took longer than ${limit}, so it was stopped and the browser was restarted.`
}

export class BrowserWorker extends Context.Service<BrowserWorker, {
  /** Claims and starts as many jobs as there are free slots (and memory allows). Returns how many started. */
  readonly poll: Effect.Effect<number>
  /** Polls until interrupted. */
  readonly run: Effect.Effect<never>
  /** Stops claiming new jobs; runs in progress carry on. */
  readonly stop: Effect.Effect<void>
  /** Waits for the runs in progress to finish, up to `timeoutMs`. */
  readonly drain: (timeoutMs: number) => Effect.Effect<void>
  /** Stop, drain for up to `drainMs`, then hand anything unfinished back to the queue. */
  readonly shutdown: (drainMs: number) => Effect.Effect<{ readonly released: number }>
  readonly health: Effect.Effect<WorkerHealth>
  /** Runs in progress now. */
  readonly running: Effect.Effect<number>
}>()("ferrit/BrowserWorker") {
  static readonly layer = (options: WorkerOptions) =>
    Layer.effect(
      BrowserWorker,
      Effect.gen(function*() {
        const queue = yield* BrowserJobQueue
        const checker = yield* CheckerService
        const clock = yield* Clock
        const runner = yield* Effect.serviceOption(BrowserRunner)
        const monitor = yield* Effect.serviceOption(ResourceMonitor)
        const scope = yield* Effect.scope
        const leaseMs = options.leaseMs ?? 90_000
        const perTeam = options.perTeam ?? 2
        const pollMs = options.pollMs ?? 1_000
        const jobTimeoutMs = options.jobTimeoutMs ?? 600_000
        const thresholds = { ...DEFAULT_THRESHOLDS, ...options.memory }
        const inFlight = yield* Ref.make(new Map<string, Fiber.Fiber<void>>())
        const stopped = yield* Ref.make(false)
        const lastPollAt = yield* Ref.make<DateTime.Utc | undefined>(undefined)
        const lastRecycleAt = yield* Ref.make(0)

        const log = (message: string) => Effect.logInfo(`worker=${options.workerId} ${message}`)
        const leaseFrom = (now: DateTime.Utc) => DateTime.add(now, { milliseconds: leaseMs })

        /** Replaces the browsers, at most once a minute. */
        const recycleBrowsers = (why: string) =>
          Effect.gen(function*() {
            if (runner._tag === "None") return
            const now = Date.now()
            if (now - (yield* Ref.get(lastRecycleAt)) < 60_000) return
            yield* Ref.set(lastRecycleAt, now)
            yield* log(`replacing browsers: ${why}`)
            yield* runner.value.recycle
          })

        /** Renews the claim while the run lasts; resolves `lost` if the job is no longer ours. */
        const keepRenewing = (job: BrowserJob, lost: Deferred.Deferred<void>) =>
          Effect.forever(
            Effect.sleep(`${Math.max(1_000, Math.floor(leaseMs / 3))} millis`).pipe(
              Effect.andThen(clock.now),
              Effect.flatMap((now) => queue.renew(job.id, options.workerId, leaseFrom(now))),
              Effect.flatMap((ours) => (ours ? Effect.void : Deferred.succeed(lost, undefined))),
              Effect.catch((error) => Effect.logWarning(`worker=${options.workerId} couldn't renew job=${job.id}: ${error.operation}`)),
            ),
          )

        const process = (job: BrowserJob) =>
          Effect.gen(function*() {
            yield* log(`job=${job.id} monitor=${job.monitorId} attempt=${job.attempts}`)
            const lost = yield* Deferred.make<void>()
            const renewing = yield* Effect.forkChild(keepRenewing(job, lost))
            const outcome = yield* checker.runAutoTest(job.monitorId).pipe(
              Effect.map((result) => ({ _tag: "Done" as const, checkId: result.id })),
              Effect.timeoutOption(`${jobTimeoutMs} millis`),
              Effect.map(Option.getOrElse(() => ({ _tag: "TimedOut" as const }))),
              Effect.raceFirst(Deferred.await(lost).pipe(Effect.as({ _tag: "Lost" as const }))),
              Effect.exit,
            )
            yield* Fiber.interrupt(renewing)
            const now = yield* clock.now
            if (outcome._tag === "Failure") {
              const error = Cause.squash(outcome.cause)
              const message = typeof error === "object" && error !== null && "message" in error && typeof error.message === "string" && !("operation" in error)
                ? error.message
                : "The browser worker couldn't run it."
              return yield* queue.fail(job.id, options.workerId, now, message)
            }
            switch (outcome.value._tag) {
              case "Done":
                return yield* queue.complete(job.id, options.workerId, now, outcome.value.checkId)
              case "TimedOut":
                yield* queue.fail(job.id, options.workerId, now, JOB_TIMEOUT_MESSAGE(jobTimeoutMs))
                return yield* recycleBrowsers(`job=${job.id} ran past its deadline`)
              case "Lost":
                // Another worker has it now (this one stalled past its lease): leave the queue alone.
                return yield* Effect.logWarning(`worker=${options.workerId} lost its claim on job=${job.id}; stopped the run`)
            }
          }).pipe(
            Effect.catch((error) => Effect.logError(`worker=${options.workerId} job=${job.id} not reported: ${error.operation}`)),
            Effect.ensuring(Ref.update(inFlight, (map) => {
              const next = new Map(map)
              next.delete(job.id)
              return next
            })),
          )

        const memoryNow = monitor._tag === "None"
          ? Effect.succeed(undefined)
          : monitor.value.memory.pipe(Effect.map((reading) => ({ ...reading, pressure: pressureOf(reading, thresholds) })))

        const poll = Effect.gen(function*() {
          if (yield* Ref.get(stopped)) return 0
          const now = yield* clock.now
          yield* queue.reclaimExpired(now)
          yield* Ref.set(lastPollAt, now)
          const memory = yield* memoryNow
          if (memory !== undefined && memory.pressure !== "ok") {
            if (memory.pressure === "critical") yield* recycleBrowsers(`memory at ${Math.round((memory.usedBytes / memory.limitBytes) * 100)}% of the limit`)
            return 0
          }
          const free = options.maxConcurrent - (yield* Ref.get(inFlight)).size
          if (free <= 0) return 0
          const jobs = yield* queue.claim(options.workerId, now, { max: free, leaseMs, perTeam })
          for (const job of jobs) {
            // Started in the worker's scope, so a stopped poll loop doesn't cut runs
            // short; it waits until it's counted, so it can't finish uncounted.
            const counted = yield* Deferred.make<void>()
            const fiber = yield* Effect.forkIn(Deferred.await(counted).pipe(Effect.andThen(process(job))), scope)
            yield* Ref.update(inFlight, (map) => new Map(map).set(job.id, fiber))
            yield* Deferred.succeed(counted, undefined)
          }
          return jobs.length
        }).pipe(Effect.catch((error) => Effect.logWarning(`worker=${options.workerId} poll failed: ${error.operation}`).pipe(Effect.as(0))))

        const drain = (timeoutMs: number) =>
          Effect.gen(function*() {
            const fibers = [...(yield* Ref.get(inFlight)).values()]
            yield* Fiber.joinAll(fibers).pipe(Effect.timeoutOption(`${timeoutMs} millis`), Effect.asVoid)
          })

        return BrowserWorker.of({
          poll,
          run: Effect.forever(poll.pipe(Effect.andThen(Effect.sleep(`${pollMs} millis`)))),
          stop: Ref.set(stopped, true),
          drain,
          shutdown: (drainMs) =>
            Effect.gen(function*() {
              yield* Ref.set(stopped, true)
              yield* drain(drainMs)
              const left = [...(yield* Ref.get(inFlight)).entries()]
              for (const [jobId, fiber] of left) {
                yield* Fiber.interrupt(fiber)
                yield* queue.release(jobId, options.workerId).pipe(Effect.catch(() => Effect.void))
              }
              if (left.length > 0) yield* log(`handed ${left.length} unfinished job(s) back to the queue`)
              return { released: left.length }
            }),
          health: Effect.gen(function*() {
            const stopping = yield* Ref.get(stopped)
            const last = yield* Ref.get(lastPollAt)
            const now = yield* clock.now
            const fresh = last !== undefined && now.epochMilliseconds - last.epochMilliseconds < Math.max(30_000, pollMs * 5)
            const memory = yield* memoryNow
            return {
              ok: !stopping && fresh,
              stopping,
              running: (yield* Ref.get(inFlight)).size,
              ...(last === undefined ? {} : { lastPollAt: DateTime.formatIso(last) }),
              ...(memory === undefined ? {} : { memory }),
            }
          }),
          running: Ref.get(inFlight).pipe(Effect.map((map) => map.size)),
        })
      }),
    )
}
