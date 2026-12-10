import { describe, expect, it } from "vitest"
import { DateTime, Deferred, Effect, Exit, Layer, Option, Redacted } from "effect"
import { makeMonitor, type MakeMonitorInput } from "../domain/Monitor.ts"
import { RunnerError } from "../domain/errors.ts"
import { CheckRepository } from "./CheckRepository.ts"
import { CheckerService } from "./CheckerService.ts"
import { Clock } from "./Clock.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"
import { AutoTestRunRepository } from "./autotest/AutoTestRunRepository.ts"
import { SecretStore } from "./secrets/SecretStore.ts"
import { makeFakeHttpChecker } from "../../test/test-layers/HttpCheckerFake.ts"
import { failedResult, makeFakeBrowserRunner, passedResult } from "../../test/test-layers/FakeBrowserRunner.ts"

const T0 = "2026-02-01T00:10:00Z"
const created = DateTime.makeUnsafe(new Date("2026-02-01T00:00:00Z"))

const SCRIPT = `Go to https://shop.example.com/login
Type "{{secret.SHOP_PASSWORD}}" into "Password"
Click "Sign in"`

const autoTestInput = (id: string, overrides: Partial<MakeMonitorInput> = {}): MakeMonitorInput => ({
  id,
  teamId: "team-1",
  createdByUserId: "u-1",
  kind: "auto_test",
  name: id,
  url: "",
  script: SCRIPT,
  autoTestSettings: { browser: "webkit", device: "mobile", blockRequests: ["analytics"] },
  intervalMinutes: 5,
  timeoutMs: 12_000,
  paused: false,
  createdAt: created,
  updatedAt: created,
  ...overrides,
})

const layerWith = (runner: Layer.Layer<never> | ReturnType<typeof makeFakeBrowserRunner>["layer"] | undefined) => {
  const base = Layer.mergeAll(
    MonitorRepository.layerInMemory,
    CheckRepository.layerInMemory,
    AutoTestRunRepository.layerInMemory,
    SecretStore.layerInMemory,
    makeFakeHttpChecker().layer,
    Clock.layerFixed(T0),
    IdGenerator.layerDeterministic,
    ...(runner === undefined ? [] : [runner]),
  )
  return CheckerService.layerWithOptions({ retryDelayMs: 0 }).pipe(Layer.provideMerge(base))
}

const seed = (input: MakeMonitorInput) =>
  Effect.gen(function*() {
    const monitor = yield* makeMonitor(input)
    yield* (yield* MonitorRepository).create(monitor)
    return monitor
  })

const seedSecrets = Effect.gen(function*() {
  const store = yield* SecretStore
  yield* store.set("team-1", "SHOP_PASSWORD", Redacted.make("hunter2"), "u-1", created)
  yield* store.set("team-1", "UNUSED", Redacted.make("nope"), "u-1", created)
})

describe("CheckerService: auto tests", () => {
  it("runs the script with the monitor's settings and only the secrets it uses", async () => {
    const runner = makeFakeBrowserRunner((script) => Effect.succeed(passedResult(script, 4321)))
    const result = await Effect.runPromise(Effect.gen(function*() {
      yield* seedSecrets
      yield* seed(autoTestInput("j1"))
      return yield* (yield* CheckerService).checkOne("j1")
    }).pipe(Effect.provide(layerWith(runner.layer))))

    expect(result.success).toBe(true)
    expect(result.latencyMs).toBe(4321)
    expect(result.errorTag).toBeUndefined()
    const call = runner.calls[0]
    expect(call?.script.steps[0]?.actions.map((a) => a._tag)).toEqual(["GoTo", "Type", "Click"])
    expect(call?.options).toMatchObject({ browser: "webkit", device: "mobile", actionTimeoutMs: 12_000, blockRequests: ["analytics"], blockPrivateNetwork: true })
    expect([...(call?.options.secrets?.keys() ?? [])]).toEqual(["SHOP_PASSWORD"])
    expect(Redacted.value(call?.options.secrets?.get("SHOP_PASSWORD") as Redacted.Redacted<string>)).toBe("hunter2")
  })

  it("records a failed auto test with its summary, keeps the run's details, and marks the monitor down", async () => {
    const runner = makeFakeBrowserRunner(() => Effect.succeed(failedResult(3, 'couldn\'t find "Sign in" on the page.')))
    const outcome = await Effect.runPromise(Effect.gen(function*() {
      yield* seed(autoTestInput("j1"))
      const result = yield* (yield* CheckerService).checkOne("j1")
      const runs = yield* AutoTestRunRepository
      const stored = yield* runs.findByCheckId(result.id)
      const png = yield* runs.screenshot(result.id, 0)
      const monitor = yield* (yield* MonitorRepository).findById("j1")
      return { result, stored, png, monitor }
    }).pipe(Effect.provide(layerWith(runner.layer))))

    expect(outcome.result.success).toBe(false)
    expect(outcome.result.errorTag).toBe("AutoTestFailed")
    expect(outcome.result.errorMessage).toBe('Failed at line 3 after 2.0s: couldn\'t find "Sign in" on the page.')
    expect(Option.getOrThrow(outcome.stored).result.screenshots).toEqual([{ name: "failure", line: 3 }])
    expect(Option.getOrThrow(outcome.png)).toEqual(new Uint8Array([137, 80, 78, 71]))
    expect(Option.getOrThrow(outcome.monitor).lastStatus).toBe("down")
  })

  it("says clearly when the server has no browser runner", async () => {
    const exit = await Effect.runPromiseExit(Effect.gen(function*() {
      yield* seed(autoTestInput("j1"))
      return yield* (yield* CheckerService).checkOne("j1")
    }).pipe(Effect.provide(layerWith(undefined))))
    expect(Exit.isFailure(exit) && JSON.stringify(exit.cause)).toContain("This server can't run auto tests")
  })

  it("records nothing against the site when the runner itself fails", async () => {
    const runner = makeFakeBrowserRunner(() => Effect.fail(new RunnerError({ message: "Chromium couldn't start." })))
    const outcome = await Effect.runPromise(Effect.gen(function*() {
      yield* seed(autoTestInput("j1"))
      const exit = yield* Effect.exit((yield* CheckerService).checkOne("j1"))
      const recent = yield* (yield* CheckRepository).listRecent("j1", 10)
      const monitor = yield* (yield* MonitorRepository).findById("j1")
      return { exit, recent, monitor }
    }).pipe(Effect.provide(layerWith(runner.layer))))
    expect(Exit.isFailure(outcome.exit) && JSON.stringify(outcome.exit.cause)).toContain("RunnerError")
    expect(outcome.recent).toEqual([])
    expect(Option.getOrThrow(outcome.monitor).lastStatus).toBeUndefined()
  })
})

describe("CheckerService.tick with auto tests", () => {
  it("checks HTTP monitors inline and starts due auto tests in the background, claimed first", async () => {
    const outcome = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const gate = yield* Deferred.make<void>()
      const runner = makeFakeBrowserRunner((script) => Effect.as(Deferred.await(gate), passedResult(script)))
      return yield* Effect.gen(function*() {
        yield* seed(autoTestInput("j1"))
        yield* seed({ ...autoTestInput("h1"), kind: "http", url: "https://example.com/health", script: undefined, autoTestSettings: undefined, timeoutMs: 10_000 })
        const checker = yield* CheckerService
        const monitors = yield* MonitorRepository
        const checks = yield* CheckRepository

        const tick = yield* checker.tick()
        // The auto test is still running (the gate is closed), yet the tick is done and the auto test is claimed.
        const whileRunning = yield* checks.listRecent("j1", 10)
        const claimed = Option.getOrThrow(yield* monitors.findById("j1")).nextCheckAt
        const secondTick = yield* checker.tick()

        yield* Deferred.succeed(gate, undefined)
        let finished = yield* checks.listRecent("j1", 10)
        for (let i = 0; i < 50 && finished.length === 0; i++) {
          yield* Effect.sleep("10 millis")
          finished = yield* checks.listRecent("j1", 10)
        }
        return { tick, whileRunning, claimed, secondTick, finished, calls: runner.calls.length }
      }).pipe(Effect.provide(layerWith(runner.layer)))
    })))

    expect(outcome.tick).toEqual({ checked: 1, autoTestsStarted: 1 })
    expect(outcome.whileRunning).toEqual([])
    expect(DateTime.formatIso(outcome.claimed)).toBe("2026-02-01T00:15:00.000Z")
    expect(outcome.secondTick).toEqual({ checked: 0, autoTestsStarted: 0 })
    expect(outcome.finished.map((c) => c.success)).toEqual([true])
    expect(outcome.calls).toBe(1)
  })

  it("keeps checking other monitors when one can't be checked", async () => {
    const tick = await Effect.runPromise(Effect.gen(function*() {
      const repo = yield* MonitorRepository
      const blocked = yield* makeMonitor({ ...autoTestInput("h-local"), kind: "http", url: "http://localhost/health", script: undefined, autoTestSettings: undefined, timeoutMs: 10_000 })
      yield* repo.create(blocked)
      yield* seed({ ...autoTestInput("h-ok"), kind: "http", url: "https://example.com/health", script: undefined, autoTestSettings: undefined, timeoutMs: 10_000 })
      return yield* (yield* CheckerService).tick()
    }).pipe(Effect.provide(layerWith(undefined))))
    expect(tick).toEqual({ checked: 1, autoTestsStarted: 0 })
  })

  it("skips auto tests (but still reschedules them) when there's no runner", async () => {
    const outcome = await Effect.runPromise(Effect.gen(function*() {
      yield* seed(autoTestInput("j1"))
      const tick = yield* (yield* CheckerService).tick()
      const monitor = Option.getOrThrow(yield* (yield* MonitorRepository).findById("j1"))
      return { tick, next: DateTime.formatIso(monitor.nextCheckAt) }
    }).pipe(Effect.provide(layerWith(undefined))))
    expect(outcome.tick).toEqual({ checked: 0, autoTestsStarted: 0 })
    expect(outcome.next).toBe("2026-02-01T00:15:00.000Z")
  })
})
