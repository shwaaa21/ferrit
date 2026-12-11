import { describe, expect, it } from "vitest"
import { DateTime, Effect, Exit, Layer, Option, Redacted } from "effect"
import { TeamMember } from "../../domain/TeamMember.ts"
import { CheckResult } from "../../domain/CheckResult.ts"
import { Monitor } from "../../domain/Monitor.ts"
import { AlertChannel } from "../../domain/AlertChannel.ts"
import { AlertChannelRepository } from "../AlertChannelRepository.ts"
import { AlertNotificationRepository } from "../AlertNotificationRepository.ts"
import { AlertService } from "../AlertService.ts"
import { AutoTestRunRepository } from "../autotest/AutoTestRunRepository.ts"
import { ScriptVersionRepository, TriageRepository } from "../autotest/ScriptHistoryRepository.ts"
import { CheckRepository } from "../CheckRepository.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { MonitorRepository } from "../MonitorRepository.ts"
import { MonitorService } from "../MonitorService.ts"
import { PolicyService } from "../PolicyService.ts"
import { SecretStore } from "../secrets/SecretStore.ts"
import { TeamMemberRepository } from "../TeamMemberRepository.ts"
import { AiSettingsStore } from "./AiSettingsStore.ts"
import { AutoTestTriage } from "./AutoTestTriage.ts"
import type { LanguageModelShape, ModelResponse } from "./LanguageModel.ts"
import { ModelProviders } from "./ModelProviders.ts"
import { TeamAiService } from "./TeamAiService.ts"
import { makeFakeAdapter, makeFakeLanguageModel, replyText } from "../../../test/test-layers/FakeLanguageModel.ts"
import { failedResult, makeFakeBrowserRunner, passedResult } from "../../../test/test-layers/FakeBrowserRunner.ts"
import { makeFakeEmailService } from "../../../test/test-layers/EmailServiceFake.ts"

// Triage before alerts (docs/auto-tests.md §6.4a): once per incident, verdicts
// in the alert email, fixes applied only with approval or after two replays.

const usage = { inputTokens: 500, outputTokens: 50, cachedInputTokens: 0 }
const call = (name: string, input: unknown, id = `c-${name}-${Math.random()}`): ModelResponse => ({ content: [{ type: "tool_call", id, name, input }], stop: "tool_calls", usage })

const SCRIPT = 'Go to https://shop.example.com\nClick the button "Add to bag"\nExpect to see "Added"'
const FIXED = SCRIPT.replace("Add to bag", "Add to basket")
const at = (minute: number) => DateTime.makeUnsafe(new Date(`2026-12-11T09:${String(minute).padStart(2, "0")}:00Z`))

const setup = (
  agent: ReadonlyArray<ModelResponse>,
  options: { readonly replay?: Parameters<typeof makeFakeBrowserRunner>[0]; readonly connect?: boolean; readonly slow?: boolean } = {},
) => {
  const fake = makeFakeLanguageModel([replyText("OK"), ...agent])
  const model: LanguageModelShape = options.slow === true
    ? { ...fake.model, respond: (r) => (fake.requests.length >= 1 ? Effect.sleep("40 millis").pipe(Effect.andThen(fake.model.respond(r))) : fake.model.respond(r)) }
    : fake.model
  const runner = makeFakeBrowserRunner(options.replay ?? ((script) => Effect.succeed(passedResult(script))))
  const email = makeFakeEmailService()
  const base = Layer.mergeAll(
    TeamMemberRepository.layerInMemory, AiSettingsStore.layerInMemory, SecretStore.layerInMemory, MonitorRepository.layerInMemory,
    CheckRepository.layerInMemory, AutoTestRunRepository.layerInMemory, ScriptVersionRepository.layerInMemory, TriageRepository.layerInMemory,
    AlertChannelRepository.layerInMemory, AlertNotificationRepository.layerInMemory,
    Clock.layerFixed("2026-12-11T10:00:00Z"), IdGenerator.layerDeterministic,
    ModelProviders.layer({ anthropic: makeFakeAdapter(model).adapter }), runner.layer, email.layer,
  )
  const withPolicy = PolicyService.layer.pipe(Layer.provideMerge(base))
  const services = Layer.mergeAll(TeamAiService.layer, MonitorService.layer).pipe(Layer.provideMerge(withPolicy))
  const withTriage = AutoTestTriage.layerWithOptions().pipe(Layer.provideMerge(services))
  const layer = AlertService.layerWithOptions({ retrySchedule: undefined, triageWait: options.slow === true ? "5 millis" : "2 minutes" }).pipe(Layer.provideMerge(withTriage))

  const seed = (settings: { readonly autoApplyFixes?: boolean } = {}) =>
    Effect.gen(function*() {
      const now = DateTime.makeUnsafe(0)
      yield* (yield* TeamMemberRepository).create(new TeamMember({ teamId: "t1", userId: "admin", role: "admin", createdAt: now }))
      yield* (yield* TeamMemberRepository).create(new TeamMember({ teamId: "t1", userId: "viewer", role: "viewer", createdAt: now }))
      if (options.connect !== false) {
        yield* (yield* TeamAiService).save("t1", { provider: "anthropic", model: "claude-opus-5-5", apiKey: Redacted.make("sk-test-1234") }, "admin")
      }
      const monitor = yield* (yield* MonitorService).create({
        teamId: "t1", kind: "auto_test", name: "Buy", script: SCRIPT, intervalMinutes: 5,
        autoTestSettings: { browser: "chromium", device: "desktop", ...settings },
      }, "admin")
      const checks = yield* CheckRepository
      const runs = yield* AutoTestRunRepository
      yield* checks.insert(new CheckResult({ id: "pass-0", monitorId: monitor.id, checkedAt: at(0), success: true, latencyMs: 900 }))
      for (const [id, minute] of [["fail-1", 5], ["fail-2", 10]] as const) {
        yield* checks.insert(new CheckResult({ id, monitorId: monitor.id, checkedAt: at(minute), success: false, latencyMs: 2000, errorMessage: "Failed at line 2" }))
        yield* runs.save(id, monitor.id, failedResult(2, 'couldn\'t find the button "Add to bag" on the page.'))
      }
      yield* (yield* AlertChannelRepository).replaceAll(monitor.id, [new AlertChannel({ id: "ch1", monitorId: monitor.id, email: "team@example.com", createdAt: now })])
      // The checker records the monitor as down after the first failure.
      const stored = Option.getOrThrow(yield* (yield* MonitorRepository).findById(monitor.id))
      return { monitor: stored, failure: new CheckResult({ id: "fail-2", monitorId: monitor.id, checkedAt: at(10), success: false, latencyMs: 2000, errorMessage: "Failed at line 2" }) }
    })

  const run = <A, E>(program: Effect.Effect<A, E, AutoTestTriage | AlertService | MonitorRepository | ScriptVersionRepository | TriageRepository | MonitorService | TeamMemberRepository | TeamAiService | CheckRepository | AutoTestRunRepository | AlertChannelRepository>) =>
    Effect.runPromiseExit(Effect.scoped(program.pipe(Effect.provide(layer))))
  return { run, seed, requests: fake.requests, runner, email }
}

const markDown = (monitor: Monitor) =>
  Effect.gen(function*() {
    const repo = yield* MonitorRepository
    const down = new Monitor({ ...monitor, lastStatus: "down" })
    yield* repo.update(down)
    return down
  })

const failure = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "")

describe("AutoTestTriage", () => {
  it("finds a fix once per incident, and doesn't apply it without approval", async () => {
    const t = setup([call("propose_fix", { script: FIXED, explanation: "The button Add to bag is now Add to basket." })])
    const exit = await t.run(Effect.gen(function*() {
      const { monitor, failure: fail } = yield* t.seed()
      const triage = yield* AutoTestTriage
      const first = yield* triage.forFailure(monitor, fail)
      const again = yield* triage.forFailure(monitor, fail)
      const script = Option.getOrThrow(yield* (yield* MonitorRepository).findById(monitor.id)).script
      return { first, again, script }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    const first = Option.getOrThrow(exit.value.first)
    expect(first).toMatchObject({ verdict: "fix", proposedScript: FIXED, applied: "no", baseScript: SCRIPT, model: "claude-opus-5-5", inputTokens: 500, outputTokens: 50 })
    expect(Option.getOrThrow(exit.value.again).id).toBe(first.id)
    expect(exit.value.script).toBe(SCRIPT)
    // One connection test plus one triage turn: the second call reused the verdict.
    expect(t.requests).toHaveLength(2)
    // The brief mentions both failures.
    expect(JSON.stringify(t.requests[1]?.messages[0])).toContain("The run before also failed, at line 2")
  })

  it("applies a fix automatically when opted in, after a second clean replay, as a new version", async () => {
    const t = setup([call("propose_fix", { script: FIXED, explanation: "Renamed button." })])
    const exit = await t.run(Effect.gen(function*() {
      const { monitor, failure: fail } = yield* t.seed({ autoApplyFixes: true })
      const triage = Option.getOrThrow(yield* (yield* AutoTestTriage).forFailure(monitor, fail))
      const script = Option.getOrThrow(yield* (yield* MonitorRepository).findById(monitor.id)).script
      const versions = yield* (yield* ScriptVersionRepository).list(monitor.id, 5)
      return { triage, script, versions }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value.triage.applied).toBe("auto")
    expect(exit.value.script).toBe(FIXED)
    expect(exit.value.versions.map((v) => [v.version, v.author.kind])).toEqual([[2, "ai"], [1, "user"]])
    expect(t.runner.calls).toHaveLength(2)
  })

  it("doesn't auto-apply when the second replay fails", async () => {
    let replays = 0
    const t = setup([call("propose_fix", { script: FIXED, explanation: "Renamed button." })], {
      replay: (script) => Effect.succeed(++replays === 1 ? passedResult(script) : failedResult(3, "flaky")),
    })
    const exit = await t.run(Effect.gen(function*() {
      const { monitor, failure: fail } = yield* t.seed({ autoApplyFixes: true })
      const triage = Option.getOrThrow(yield* (yield* AutoTestTriage).forFailure(monitor, fail))
      return { triage, script: Option.getOrThrow(yield* (yield* MonitorRepository).findById(monitor.id)).script }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value.triage.applied).toBe("no")
    expect(exit.value.script).toBe(SCRIPT)
  })

  it("applies a fix with approval, once, and only onto the script it was made for", async () => {
    const t = setup([call("propose_fix", { script: FIXED, explanation: "Renamed button." })])
    const exit = await t.run(Effect.gen(function*() {
      const { monitor, failure: fail } = yield* t.seed()
      const triage = yield* AutoTestTriage
      const found = Option.getOrThrow(yield* triage.forFailure(monitor, fail))
      const byViewer = yield* Effect.exit(triage.apply(monitor.id, found.id, "viewer"))
      const applied = yield* triage.apply(monitor.id, found.id, "admin")
      const twice = yield* Effect.exit(triage.apply(monitor.id, found.id, "admin"))
      const versions = yield* (yield* ScriptVersionRepository).list(monitor.id, 5)
      return { byViewer, applied, twice, versions }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(failure(exit.value.byViewer)).toContain("NotAuthorized")
    expect(exit.value.applied.script).toBe(FIXED)
    expect(failure(exit.value.twice)).toContain("already been applied")
    expect(exit.value.versions[0]).toMatchObject({ version: 2, author: { kind: "ai", approvedByUserId: "admin" }, note: "Renamed button." })
  })

  it("does nothing without an AI provider", async () => {
    const t = setup([], { connect: false })
    const exit = await t.run(Effect.gen(function*() {
      const { monitor, failure: fail } = yield* t.seed()
      return yield* (yield* AutoTestTriage).forFailure(monitor, fail)
    }))
    expect(Exit.isSuccess(exit) && Option.isNone(exit.value)).toBe(true)
  })
})

describe("AlertService with triage", () => {
  it("says the site changed and shows the fix in the down alert", async () => {
    const t = setup([call("propose_fix", { script: FIXED, explanation: "The button Add to bag is now Add to basket." })])
    const exit = await t.run(Effect.gen(function*() {
      const { monitor, failure: fail } = yield* t.seed()
      return yield* (yield* AlertService).evaluate(yield* markDown(monitor), fail)
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value.action).toBe("down")
    const [mail] = t.email.delivered
    expect(mail?.subject).toBe("[Ferrit] Buy: the site changed, fix ready")
    expect(mail?.body).toContain("The button Add to bag is now Add to basket.")
    expect(mail?.body).toContain('- Click the button "Add to bag"')
    expect(mail?.body).toContain('+ Click the button "Add to basket"')
    expect(mail?.body).toContain("Apply fix or review:")
  })

  it("marks a broken site as a site problem", async () => {
    const t = setup([call("report_site_broken", { reason: "The basket page returns 500 Internal Server Error." })])
    const exit = await t.run(Effect.gen(function*() {
      const { monitor, failure: fail } = yield* t.seed()
      return yield* (yield* AlertService).evaluate(yield* markDown(monitor), fail)
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(t.email.delivered[0]?.subject).toBe("[Ferrit] Buy: the site looks broken")
    expect(t.email.delivered[0]?.body).toContain("500 Internal Server Error")
  })

  it("sends the plain alert when triage is slow, then the verdict as an update", async () => {
    const t = setup([call("propose_fix", { script: FIXED, explanation: "Renamed button." })], { slow: true })
    const exit = await t.run(Effect.gen(function*() {
      const { monitor, failure: fail } = yield* t.seed()
      yield* (yield* AlertService).evaluate(yield* markDown(monitor), fail)
      const first = t.email.delivered.map((m) => m.subject)
      for (let i = 0; i < 50 && t.email.delivered.length < 2; i++) yield* Effect.sleep("10 millis")
      return first
    }))
    if (!Exit.isSuccess(exit)) throw new Error(failure(exit))
    expect(exit.value).toEqual(["[Ferrit] Buy is failing"])
    expect(t.email.delivered[1]?.subject).toBe("[Ferrit] Update on Buy")
    expect(t.email.delivered[1]?.body).toContain("Renamed button.")
  })
})
