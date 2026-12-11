import { Cause, Context, DateTime, Deferred, Effect, Fiber, Layer, Ref } from "effect"
import type { BrowserJob } from "../../domain/jobs/BrowserJob.ts"
import { CheckerService } from "../CheckerService.ts"
import { Clock } from "../Clock.ts"
import { BrowserJobQueue } from "./BrowserJobQueue.ts"

// A browser worker (J5): claims auto test runs from the queue, runs them with
// this process's browser runner, and reports back. It renews each claim while
// the run lasts, so if the process dies its jobs go back on the queue for
// another worker. Any number of workers can share one queue.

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
}

export class BrowserWorker extends Context.Service<BrowserWorker, {
  /** Claims and starts as many jobs as there are free slots. Returns how many started. */
  readonly poll: Effect.Effect<number>
  /** Polls until interrupted. */
  readonly run: Effect.Effect<never>
  /** Stops claiming new jobs (for a graceful shutdown); runs in progress carry on. */
  readonly stop: Effect.Effect<void>
  /** Waits for the runs in progress to finish, up to `timeoutMs`. */
  readonly drain: (timeoutMs: number) => Effect.Effect<void>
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
        const scope = yield* Effect.scope
        const leaseMs = options.leaseMs ?? 90_000
        const perTeam = options.perTeam ?? 2
        const pollMs = options.pollMs ?? 1_000
        const inFlight = yield* Ref.make(new Map<string, Fiber.Fiber<void>>())
        const stopped = yield* Ref.make(false)

        const leaseFrom = (now: DateTime.Utc) => DateTime.add(now, { milliseconds: leaseMs })

        /** Keeps the claim alive while the run lasts. */
        const keepRenewing = (job: BrowserJob) =>
          Effect.forever(
            Effect.sleep(`${Math.max(1_000, Math.floor(leaseMs / 3))} millis`).pipe(
              Effect.andThen(clock.now),
              Effect.flatMap((now) => queue.renew(job.id, options.workerId, leaseFrom(now))),
              Effect.catch((error) => Effect.logWarning(`worker=${options.workerId} couldn't renew job=${job.id}: ${error.operation}`)),
            ),
          )

        const process = (job: BrowserJob) =>
          Effect.gen(function*() {
            yield* Effect.logInfo(`worker=${options.workerId} job=${job.id} monitor=${job.monitorId} attempt=${job.attempts}`)
            const renewing = yield* Effect.forkChild(keepRenewing(job))
            const outcome = yield* Effect.exit(checker.runAutoTest(job.monitorId))
            yield* Fiber.interrupt(renewing)
            const now = yield* clock.now
            if (outcome._tag === "Success") {
              yield* queue.complete(job.id, options.workerId, now, outcome.value.id)
            } else {
              const error = Cause.squash(outcome.cause)
              const message = typeof error === "object" && error !== null && "message" in error && typeof error.message === "string" && !("operation" in error)
                ? error.message
                : "The browser worker couldn't run it."
              yield* queue.fail(job.id, options.workerId, now, message)
            }
          }).pipe(
            Effect.catch((error) => Effect.logError(`worker=${options.workerId} job=${job.id} not reported: ${error.operation}`)),
            Effect.ensuring(Ref.update(inFlight, (map) => {
              const next = new Map(map)
              next.delete(job.id)
              return next
            })),
          )

        const poll = Effect.gen(function*() {
          if (yield* Ref.get(stopped)) return 0
          const now = yield* clock.now
          yield* queue.reclaimExpired(now)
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

        return BrowserWorker.of({
          poll,
          run: Effect.forever(poll.pipe(Effect.andThen(Effect.sleep(`${pollMs} millis`)))),
          stop: Ref.set(stopped, true),
          drain: (timeoutMs) =>
            Effect.gen(function*() {
              const fibers = [...(yield* Ref.get(inFlight)).values()]
              yield* Fiber.joinAll(fibers).pipe(Effect.timeoutOption(`${timeoutMs} millis`), Effect.asVoid)
            }),
          running: Ref.get(inFlight).pipe(Effect.map((map) => map.size)),
        })
      }),
    )
}
