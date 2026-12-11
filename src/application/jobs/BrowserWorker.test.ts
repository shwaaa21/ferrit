import { describe, expect, it } from "vitest"
import { DateTime, Deferred, Effect, Exit, Fiber, Layer, Option } from "effect"
import { makeMonitor } from "../../domain/Monitor.ts"
import { RunnerError } from "../../domain/errors.ts"
import { AutoTestRunRepository } from "../autotest/AutoTestRunRepository.ts"
import { CheckRepository } from "../CheckRepository.ts"
import { CheckerService } from "../CheckerService.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { MonitorRepository } from "../MonitorRepository.ts"
import { BrowserJobQueue } from "./BrowserJobQueue.ts"
import { BrowserWorker } from "./BrowserWorker.ts"
import { makeFakeHttpChecker } from "../../../test/test-layers/HttpCheckerFake.ts"
import { makeFakeBrowserRunner, passedResult } from "../../../test/test-layers/FakeBrowserRunner.ts"

// Auto tests through the queue: the scheduler and Run now queue them, a worker
// claims and runs them, and the result lands like any other check.

const created = DateTime.makeUnsafe(new Date("2026-12-11T09:00:00Z"))
const SCRIPT = 'Go to https://shop.example.com\nExpect to see "Shop"'

const setup = (respond: Parameters<typeof makeFakeBrowserRunner>[0], worker: { readonly maxConcurrent?: number; readonly perTeam?: number } = {}) => {
  const runner = makeFakeBrowserRunner(respond)
  const base = Layer.mergeAll(
    MonitorRepository.layerInMemory, CheckRepository.layerInMemory, AutoTestRunRepository.layerInMemory, BrowserJobQueue.layerInMemory,
    makeFakeHttpChecker().layer, Clock.layerFixed("2026-12-11T10:00:00Z"), IdGenerator.layerDeterministic, runner.layer,
  )
  const checker = CheckerService.layerWithOptions({ retryDelayMs: 0, runNowTimeoutMs: 2_000 }).pipe(Layer.provideMerge(base))
  const layer = BrowserWorker.layer({ workerId: "w1", maxConcurrent: worker.maxConcurrent ?? 2, perTeam: worker.perTeam ?? 5, pollMs: 10 }).pipe(Layer.provideMerge(checker))
  const run = <A, E>(program: Effect.Effect<A, E, BrowserWorker | CheckerService | BrowserJobQueue | MonitorRepository | CheckRepository>) =>
    Effect.runPromiseExit(Effect.scoped(program.pipe(Effect.provide(layer))))
  return { run, runner }
}

const seed = (id: string, teamId = "t1") =>
  Effect.gen(function*() {
    const monitor = yield* makeMonitor({
      id, teamId, createdByUserId: "u1", kind: "auto_test", name: id, url: "", script: SCRIPT, intervalMinutes: 5, timeoutMs: 15_000,
      paused: false, createdAt: created, updatedAt: created,
    })
    yield* (yield* MonitorRepository).create(monitor)
  })

const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "")

describe("BrowserWorker", () => {
  it("runs what the scheduler queued, and records the check", async () => {
    const t = setup((script) => Effect.succeed(passedResult(script)))
    const exit = await t.run(Effect.gen(function*() {
      yield* seed("m1")
      const ticked = yield* (yield* CheckerService).tick()
      const queuedBeforePoll = t.runner.calls.length
      const worker = yield* BrowserWorker
      const started = yield* worker.poll
      yield* worker.drain(1_000)
      const checks = yield* (yield* CheckRepository).listRecent("m1", 5)
      const monitor = Option.getOrThrow(yield* (yield* MonitorRepository).findById("m1"))
      return { ticked, queuedBeforePoll, started, checks, monitor }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value.ticked).toEqual({ checked: 0, autoTestsStarted: 1 })
    // Queued, not run, by the scheduler: the worker ran it.
    expect(exit.value.queuedBeforePoll).toBe(0)
    expect(exit.value.started).toBe(1)
    expect(exit.value.checks.map((c) => c.success)).toEqual([true])
    expect(exit.value.monitor.lastStatus).toBe("up")
  })

  it("runs no more at once than it has slots", async () => {
    const gate = Effect.runSync(Deferred.make<void>())
    const t = setup((script) => Deferred.await(gate).pipe(Effect.as(passedResult(script))), { maxConcurrent: 2 })
    const exit = await t.run(Effect.gen(function*() {
      for (const id of ["m1", "m2", "m3"]) yield* seed(id)
      yield* (yield* CheckerService).tick()
      const worker = yield* BrowserWorker
      const first = yield* worker.poll
      yield* Effect.yieldNow
      const second = yield* worker.poll
      const running = yield* worker.running
      yield* Deferred.succeed(gate, undefined)
      yield* worker.drain(1_000)
      const third = yield* worker.poll
      yield* worker.drain(1_000)
      return { first, second, running, third }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value).toEqual({ first: 2, second: 0, running: 2, third: 1 })
  })

  it("marks the job failed with the runner's reason when the runner breaks", async () => {
    const t = setup(() => Effect.fail(new RunnerError({ message: "Chromium couldn't start." })))
    const exit = await t.run(Effect.gen(function*() {
      yield* seed("m1")
      const job = yield* (yield* BrowserJobQueue).enqueue({ id: "j1", kind: "auto_test_run", teamId: "t1", monitorId: "m1", priority: 0 }, created)
      const worker = yield* BrowserWorker
      yield* worker.poll
      yield* worker.drain(1_000)
      return yield* (yield* BrowserJobQueue).get(job.id)
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(Option.getOrThrow(exit.value)).toMatchObject({ status: "failed", error: "Chromium couldn't start." })
  })

  it("gives Run now its check once a worker has run it", async () => {
    const t = setup((script) => Effect.succeed(passedResult(script, 777)))
    const exit = await t.run(Effect.gen(function*() {
      yield* seed("m1")
      const worker = yield* Effect.forkChild((yield* BrowserWorker).run)
      const result = yield* (yield* CheckerService).checkOne("m1")
      yield* Fiber.interrupt(worker)
      return result
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value).toMatchObject({ monitorId: "m1", success: true, latencyMs: 777 })
  })

  it("tells Run now when no worker picks the job up", async () => {
    const t = setup((script) => Effect.succeed(passedResult(script)))
    const exit = await t.run(Effect.gen(function*() {
      yield* seed("m1")
      return yield* (yield* CheckerService).checkOne("m1")
    }).pipe(Effect.provide(Layer.empty)))
    expect(failure(exit)).toContain("No browser worker picked it up in time")
  }, 10_000)
})
