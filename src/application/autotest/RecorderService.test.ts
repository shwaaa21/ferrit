import { describe, expect, it } from "vitest"
import { DateTime, Effect, Exit, Layer, Option } from "effect"
import { TeamMember } from "../../domain/TeamMember.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { PolicyService } from "../PolicyService.ts"
import { TeamMemberRepository } from "../TeamMemberRepository.ts"
import { RecorderService } from "./RecorderService.ts"
import { makeFakeBrowserRunner, passedResult } from "../../../test/test-layers/FakeBrowserRunner.ts"

// Recordings: owned by whoever started them, lines kept in order, closed on
// finish or after being idle.

const setup = () => {
  let now = new Date("2026-12-11T10:00:00Z").getTime()
  const clock = Layer.succeed(Clock, Clock.of({ now: Effect.sync(() => DateTime.makeUnsafe(now)) }))
  const runner = makeFakeBrowserRunner((script) => Effect.succeed(passedResult(script)))
  const base = Layer.mergeAll(TeamMemberRepository.layerInMemory, clock, IdGenerator.layerDeterministic, runner.layer)
  const layer = RecorderService.layerWithOptions({ idleTimeout: "10 minutes" }).pipe(Layer.provideMerge(PolicyService.layer.pipe(Layer.provideMerge(base))))
  const run = <A, E>(program: Effect.Effect<A, E, RecorderService>) =>
    Effect.runPromiseExit(Effect.scoped(Effect.gen(function*() {
      const at = DateTime.makeUnsafe(0)
      for (const [userId, role] of [["alice", "member"], ["bob", "member"], ["vic", "viewer"]] as const) {
        yield* (yield* TeamMemberRepository).create(new TeamMember({ teamId: "t1", userId, role, createdAt: at }))
      }
      return yield* program
    }).pipe(Effect.provide(layer))))
  return { run, runner, advance: (minutes: number) => { now += minutes * 60_000 } }
}

const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "")

describe("RecorderService", () => {
  it("opens the start page, keeps each recorded line, and hands back the script on finish", async () => {
    const t = setup()
    const exit = await t.run(Effect.gen(function*() {
      const recorder = yield* RecorderService
      const started = yield* recorder.start("t1", { startUrl: "https://shop.example.com" }, "alice")
      yield* recorder.record(started.id, { _tag: "Click", x: 10, y: 20 }, "alice")
      const failed = yield* recorder.record(started.id, { _tag: "Select", option: "UK 9" }, "alice")
      const frame = yield* recorder.frame(started.id, "alice")
      const done = yield* recorder.finish(started.id, "alice")
      return { started, failed, frame, done }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value.started).toMatchObject({ viewport: { width: 1366, height: 768 }, step: { status: "passed" }, lines: ["Go to https://shop.example.com/"] })
    expect(exit.value.failed.lines).toHaveLength(2)
    expect(Option.isSome(exit.value.frame)).toBe(true)
    expect(exit.value.done.script).toBe('Go to https://shop.example.com/\nClick css "#at-10-20"')
    expect(t.runner.recorders[0]).toMatchObject({ closed: true, options: { allowedHosts: ["shop.example.com"], device: "laptop" } })
  })

  it("keeps a recording to the person who started it, one at a time", async () => {
    const t = setup()
    const exit = await t.run(Effect.gen(function*() {
      const recorder = yield* RecorderService
      const started = yield* recorder.start("t1", { startUrl: "https://shop.example.com" }, "alice")
      const byBob = yield* Effect.exit(recorder.record(started.id, { _tag: "Press", key: "Enter" }, "bob"))
      const second = yield* Effect.exit(recorder.start("t1", { startUrl: "https://shop.example.com" }, "alice"))
      const viewer = yield* Effect.exit(recorder.start("t1", { startUrl: "https://shop.example.com" }, "vic"))
      return { byBob, second, viewer }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(failure(exit.value.byBob)).toContain("NotFound")
    expect(failure(exit.value.second)).toContain("already recording")
    expect(failure(exit.value.viewer)).toContain("NotAuthorized")
  })

  it("closes a recording left idle", async () => {
    const t = setup()
    const exit = await t.run(Effect.gen(function*() {
      const recorder = yield* RecorderService
      const started = yield* recorder.start("t1", { startUrl: "https://shop.example.com" }, "alice")
      t.advance(11)
      return yield* Effect.exit(recorder.record(started.id, { _tag: "Press", key: "Enter" }, "alice"))
    }))
    expect(Exit.isSuccess(exit) && failure(exit.value)).toContain("NotFound")
    expect(t.runner.recorders[0]?.closed).toBe(true)
  })

  it("checks the start page", async () => {
    const t = setup()
    const exit = await t.run(Effect.gen(function*() {
      return yield* (yield* RecorderService).start("t1", { startUrl: "http://10.0.0.5/admin" }, "alice")
    }))
    expect(failure(exit)).toContain("private network")
  })
})
