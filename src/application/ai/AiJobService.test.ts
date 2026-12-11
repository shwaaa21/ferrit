import { describe, expect, it } from "vitest"
import { DateTime, Effect, Exit, Layer, Redacted } from "effect"
import { TeamMember } from "../../domain/TeamMember.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { PolicyService } from "../PolicyService.ts"
import { TeamMemberRepository } from "../TeamMemberRepository.ts"
import { SecretStore } from "../secrets/SecretStore.ts"
import { MonitorRepository } from "../MonitorRepository.ts"
import { CheckRepository } from "../CheckRepository.ts"
import { AutoTestRunRepository } from "../autotest/AutoTestRunRepository.ts"
import { makeMonitor } from "../../domain/Monitor.ts"
import { CheckResult } from "../../domain/CheckResult.ts"
import { AiJobService, type AiJobView } from "./AiJobService.ts"
import { AiSettingsStore } from "./AiSettingsStore.ts"
import type { LanguageModelShape, ModelResponse } from "./LanguageModel.ts"
import { ModelProviders } from "./ModelProviders.ts"
import { TeamAiService } from "./TeamAiService.ts"
import { makeFakeAdapter, makeFakeLanguageModel, replyText } from "../../../test/test-layers/FakeLanguageModel.ts"
import { failedResult, makeFakeBrowserRunner, passedResult } from "../../../test/test-layers/FakeBrowserRunner.ts"

// Authoring as a background job: start, watch, stop, and who may do what.

const usage = { inputTokens: 10, outputTokens: 5, cachedInputTokens: 0 }
const call = (name: string, input: unknown, id: string): ModelResponse => ({ content: [{ type: "tool_call", id, name, input }], stop: "tool_calls", usage })
const SCRIPT = 'Go to https://shop.example.com\nExpect to see "Shop"'

const setup = (agentReplies: ReadonlyArray<ModelResponse>, options: { readonly hang?: boolean; readonly connect?: boolean } = {}) => {
  // The first reply answers the connection test when the key is saved.
  const fake = makeFakeLanguageModel([replyText("OK"), ...agentReplies])
  const model: LanguageModelShape = options.hang === true
    ? { ...fake.model, respond: (r) => (fake.requests.length >= 2 ? Effect.never : fake.model.respond(r)) }
    : fake.model
  const runner = makeFakeBrowserRunner((script) => Effect.succeed(passedResult(script)))
  const Base = Layer.mergeAll(
    TeamMemberRepository.layerInMemory,
    AiSettingsStore.layerInMemory,
    SecretStore.layerInMemory,
    MonitorRepository.layerInMemory,
    CheckRepository.layerInMemory,
    AutoTestRunRepository.layerInMemory,
    Clock.layerFixed("2026-12-11T10:00:00Z"),
    IdGenerator.layerDeterministic,
    ModelProviders.layer({ anthropic: makeFakeAdapter(model).adapter }),
    runner.layer,
  )
  const withPolicy = PolicyService.layer.pipe(Layer.provideMerge(Base))
  const withAi = TeamAiService.layer.pipe(Layer.provideMerge(withPolicy))
  const layer = AiJobService.layer.pipe(Layer.provideMerge(withAi))
  const run = <A, E>(program: Effect.Effect<A, E, AiJobService | TeamAiService | SecretStore | MonitorRepository | CheckRepository | AutoTestRunRepository>) =>
    Effect.runPromiseExit(Effect.scoped(Effect.gen(function*() {
      const repo = yield* TeamMemberRepository
      const now = DateTime.makeUnsafe(new Date("2026-01-01T00:00:00Z"))
      yield* repo.create(new TeamMember({ teamId: "t1", userId: "admin", role: "admin", createdAt: now }))
      yield* repo.create(new TeamMember({ teamId: "t1", userId: "viewer", role: "viewer", createdAt: now }))
      if (options.connect !== false) {
        yield* (yield* TeamAiService).save("t1", { provider: "anthropic", model: "claude-opus-5-5", apiKey: Redacted.make("sk-test-1234") }, "admin")
      }
      return yield* program
    }).pipe(Effect.provide(layer))))
  return { run, requests: fake.requests, runner }
}

const waitUntilDone = (jobId: string) =>
  Effect.gen(function*() {
    const jobs = yield* AiJobService
    for (let i = 0; i < 200; i++) {
      const view = yield* jobs.get(jobId, "admin")
      if (view.status !== "running") return view
      yield* Effect.sleep("1 millis")
    }
    return yield* Effect.die("job never finished")
  })

const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "")

describe("AiJobService", () => {
  it("runs the agent in the background and reports its events and result", async () => {
    const { run, requests, runner } = setup([
      call("run_line", { line: "Go to https://shop.example.com", note: "Opening the shop" }, "c1"),
      call("submit_script", { script: SCRIPT, summary: "The shop opens.", assumptions: [] }, "c2"),
    ])
    const exit = await run(Effect.gen(function*() {
      yield* (yield* SecretStore).set("t1", "SHOP_PASSWORD", Redacted.make("hunter2"), "admin", DateTime.makeUnsafe(0))
      const started = yield* (yield* AiJobService).startAuthoring("t1", { startUrl: "https://shop.example.com", goal: "Open the shop and check it loads" }, "admin")
      const done = yield* waitUntilDone(started.id)
      const later = yield* (yield* AiJobService).get(started.id, "viewer", 3)
      return { started, done, later }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    const { started, done, later } = exit.value
    expect(started.status).toBe("running")
    expect(done).toMatchObject({ status: "finished", result: { outcome: "ready", script: SCRIPT }, draft: "Go to https://shop.example.com" })
    expect(done.events.map((e) => e.event._tag)).toEqual(["Usage", "Note", "LinePassed", "Usage", "Checking"])
    expect(later.events.map((e) => e.seq)).toEqual([4, 5])
    // The agent was told the secret's name, never its value.
    const first = JSON.stringify(requests[1]?.messages[0])
    expect(first).toContain("{{secret.SHOP_PASSWORD}}")
    expect(first).not.toContain("hunter2")
    // But the browser got the value, to type it.
    expect(runner.sessions[0]?.options.secrets?.get("SHOP_PASSWORD")).toBeDefined()
  })

  it("stops a running job, keeping what passed as a draft", async () => {
    const { run } = setup([call("run_line", { line: "Go to https://shop.example.com", note: "Opening" }, "c1")], { hang: true })
    const exit = await run(Effect.gen(function*() {
      const jobs = yield* AiJobService
      const started = yield* jobs.startAuthoring("t1", { startUrl: "https://shop.example.com", goal: "Open the shop" }, "admin")
      for (let i = 0; i < 100 && (yield* jobs.get(started.id, "admin")).draft === ""; i++) yield* Effect.sleep("1 millis")
      return yield* jobs.stop(started.id, "admin")
    }))
    expect(Exit.isSuccess(exit) && exit.value).toMatchObject({ status: "stopped", draft: "Go to https://shop.example.com" })
  })

  it("checks the start page and goal before starting", async () => {
    // A fresh setup each time: saving the key uses up the fake model's reply.
    const start = (input: Parameters<AiJobService["Service"]["startAuthoring"]>[1]) => setup([]).run(Effect.gen(function*() {
      return yield* (yield* AiJobService).startAuthoring("t1", input, "admin")
    }))
    expect(failure(await start({ startUrl: "shop", goal: "Open the shop" }))).toContain("Enter the page to start on")
    expect(failure(await start({ startUrl: "ftp://shop.example.com", goal: "Open the shop" }))).toContain("https://")
    expect(failure(await start({ startUrl: "http://192.168.1.10", goal: "Open the shop" }))).toContain("private network")
    expect(failure(await start({ startUrl: "https://shop.example.com", goal: "go" }))).toContain("Describe what the auto test should do")
  })

  it("needs a connected AI provider", async () => {
    const { run } = setup([], { connect: false })
    const exit = await run(Effect.gen(function*() {
      return yield* (yield* AiJobService).startAuthoring("t1", { startUrl: "https://shop.example.com", goal: "Open the shop" }, "admin")
    }))
    expect(failure(exit)).toContain("AiNotConfigured")
  })

  it("runs one job per team at a time", async () => {
    const { run } = setup([call("run_line", { line: "Go to https://shop.example.com", note: "x" }, "c1")], { hang: true })
    const exit = await run(Effect.gen(function*() {
      const jobs = yield* AiJobService
      yield* jobs.startAuthoring("t1", { startUrl: "https://shop.example.com", goal: "Open the shop" }, "admin")
      return yield* jobs.startAuthoring("t1", { startUrl: "https://shop.example.com", goal: "Open the shop again" }, "admin")
    }))
    expect(failure(exit)).toContain("already working on something")
  })

  it("lets viewers watch but not start or stop, and hides jobs from other teams", async () => {
    const { run } = setup([call("give_up", { reason: "x" }, "c1")])
    const exit = await run(Effect.gen(function*() {
      const jobs = yield* AiJobService
      const byViewer = yield* Effect.exit(jobs.startAuthoring("t1", { startUrl: "https://shop.example.com", goal: "Open the shop" }, "viewer"))
      const job: AiJobView = yield* jobs.startAuthoring("t1", { startUrl: "https://shop.example.com", goal: "Open the shop" }, "admin")
      const stranger = yield* Effect.exit(jobs.get(job.id, "stranger"))
      const stopByViewer = yield* Effect.exit(jobs.stop(job.id, "viewer"))
      const missing = yield* Effect.exit(jobs.get("nope", "admin"))
      return { byViewer, stranger, stopByViewer, missing }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(failure(exit.value.byViewer)).toContain("NotAuthorized")
    expect(failure(exit.value.stranger)).toContain("NotAuthorized")
    expect(failure(exit.value.stopByViewer)).toContain("NotAuthorized")
    expect(failure(exit.value.missing)).toContain("NotFound")
  })
})

const FAILING = 'Go to https://shop.example.com\nClick the button "Add to bag"\nExpect to see "Added"'
const FIXED = FAILING.replace("Add to bag", "Add to basket")

const seedFailingAutoTest = Effect.gen(function*() {
  const at = DateTime.makeUnsafe(new Date("2026-12-11T09:00:00Z"))
  const monitor = yield* makeMonitor({
    id: "m1", teamId: "t1", createdByUserId: "admin", kind: "auto_test", name: "Buy", url: "", script: FAILING,
    autoTestSettings: { browser: "chromium", device: "mobile" }, intervalMinutes: 5, timeoutMs: 30_000, paused: false, createdAt: at, updatedAt: at,
  })
  yield* (yield* MonitorRepository).create(monitor)
  yield* (yield* CheckRepository).insert(new CheckResult({ id: "chk-1", monitorId: "m1", checkedAt: at, success: false, latencyMs: 2000 }))
  yield* (yield* AutoTestRunRepository).save("chk-1", "m1", failedResult(2, 'couldn\'t find the button "Add to bag" on the page.'))
})

describe("AiJobService: Suggest a fix", () => {
  it("repairs the latest failed run, with its screenshot and settings, and returns the verdict", async () => {
    const { run, requests, runner } = setup([call("propose_fix", { script: FIXED, explanation: "Renamed button." }, "c1")])
    const exit = await run(Effect.gen(function*() {
      yield* seedFailingAutoTest
      const started = yield* (yield* AiJobService).startRepair("m1", "admin")
      return { started, done: yield* waitUntilDone(started.id) }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value.started).toMatchObject({ kind: "repair", monitorId: "m1", baseScript: FAILING })
    expect(exit.value.done).toMatchObject({ status: "finished", repair: { verdict: "fix", script: FIXED, explanation: "Renamed button." } })
    // The line before the failure was re-run, on the auto test's own device.
    expect(runner.sessions[0]?.performed.map((a) => a._tag)).toEqual(["GoTo"])
    expect(runner.sessions[0]?.options.device).toBe("mobile")
    expect(requests[1]?.messages[0]?.content.some((part) => part.type === "image")).toBe(true)
  })

  it("needs a failed run, an auto test, and write access", async () => {
    const noFailure = await setup([]).run(Effect.gen(function*() {
      const at = DateTime.makeUnsafe(0)
      yield* (yield* MonitorRepository).create(yield* makeMonitor({
        id: "m2", teamId: "t1", createdByUserId: "admin", kind: "auto_test", name: "Fine", url: "", script: FAILING,
        intervalMinutes: 5, timeoutMs: 30_000, paused: false, createdAt: at, updatedAt: at,
      }))
      return yield* (yield* AiJobService).startRepair("m2", "admin")
    }))
    expect(failure(noFailure)).toContain("no failed run")
    const viewer = await setup([]).run(Effect.gen(function*() {
      yield* seedFailingAutoTest
      return yield* (yield* AiJobService).startRepair("m1", "viewer")
    }))
    expect(failure(viewer)).toContain("NotAuthorized")
    const missing = await setup([]).run(Effect.gen(function*() {
      return yield* (yield* AiJobService).startRepair("nope", "admin")
    }))
    expect(failure(missing)).toContain("NotFound")
  })
})

describe("AiJobService: tidy a recording", () => {
  it("tidies a recorded draft into a replayed script", async () => {
    const draft = 'Go to https://shop.example.com\nClick the button "Add to basket"'
    const tidy = '# Add to basket\nGo to https://shop.example.com\nClick the button "Add to basket"\nExpect to see "Added"'
    const { run, requests } = setup([call("submit_script", { script: tidy, summary: "Adds an item.", assumptions: [] }, "c1")])
    const exit = await run(Effect.gen(function*() {
      const started = yield* (yield* AiJobService).startTidy("t1", draft, "admin")
      return yield* waitUntilDone(started.id)
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value).toMatchObject({ kind: "tidy", status: "finished", result: { outcome: "ready", script: tidy } })
    expect(JSON.stringify(requests[1]?.messages[0])).toContain("The recorded draft:")
  })

  it("needs a draft that starts with a Go to", async () => {
    const exit = await setup([]).run(Effect.gen(function*() {
      return yield* (yield* AiJobService).startTidy("t1", 'Click "x"', "admin")
    }))
    expect(failure(exit)).toContain("must start with a Go to")
  })
})
