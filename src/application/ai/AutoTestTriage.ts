import { Context, Effect, Layer, Option } from "effect"
import { hasErrors } from "../../domain/autotest/AutoTestScript.ts"
import { parseAutoTestScript } from "../../domain/autotest/parseAutoTestScript.ts"
import type { AutoTestTriage as Triage } from "../../domain/autotest/ScriptHistory.ts"
import type { CheckResult } from "../../domain/CheckResult.ts"
import { Conflict, NotFound, ValidationError, type NotAuthorized, type QuotaExceeded, type RepositoryError } from "../../domain/errors.ts"
import { Monitor } from "../../domain/Monitor.ts"
import { AutoTestRunRepository } from "../autotest/AutoTestRunRepository.ts"
import { BrowserRunner } from "../autotest/BrowserRunner.ts"
import { ScriptVersionRepository, TriageRepository } from "../autotest/ScriptHistoryRepository.ts"
import { CheckRepository } from "../CheckRepository.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { MonitorRepository } from "../MonitorRepository.ts"
import { MonitorService } from "../MonitorService.ts"
import { PolicyService } from "../PolicyService.ts"
import { SecretStore } from "../secrets/SecretStore.ts"
import { LanguageModel } from "./LanguageModel.ts"
import { repairAutoTest, type RepairRequest } from "./repairAutoTest.ts"
import { TeamAiService } from "./TeamAiService.ts"

// Triage on repeated failures (docs/auto-tests.md §6.4a): when an auto test
// fails twice in a row, the AI looks before the alert goes out. Site broken, or
// script stale (with a fix that passed a replay)? Once per incident, on the
// team's own key. A fix is applied only with approval, unless the auto test
// opted in to applying verified fixes: then only after a second clean replay,
// recorded as a new script version that Undo reverts.

export interface TriageOptions {
  /** Let the agent visit private and loopback addresses (local development only). Default false. */
  readonly allowPrivateNetwork?: boolean
}

/** Smaller than "Suggest a fix": an alert is waiting. */
const TRIAGE_LIMITS = { maxTurns: 15, maxTokens: 400_000, maxSubmissions: 2 }

export class AutoTestTriage extends Context.Service<AutoTestTriage, {
  /**
   * The triage for the incident this failed check belongs to: run now, or the
   * one already done since the auto test last passed. None when it can't run
   * (not an auto test, no AI provider, the provider or runner failed).
   */
  readonly forFailure: (monitor: Monitor, result: CheckResult) => Effect.Effect<Option.Option<Triage>, RepositoryError>
  /** The newest triage of a monitor, for its page. */
  readonly latest: (monitorId: string, actorUserId: string) => Effect.Effect<Option.Option<Triage>, NotFound | NotAuthorized | RepositoryError>
  /** Applies a triage's fix with someone's approval: a new script version by the AI, approved by them. */
  readonly apply: (
    monitorId: string,
    triageId: string,
    actorUserId: string,
  ) => Effect.Effect<Monitor, NotFound | NotAuthorized | Conflict | ValidationError | QuotaExceeded | RepositoryError>
}>()("ferrit/AutoTestTriage") {
  static readonly layerWithOptions = (options: TriageOptions = {}) =>
    Layer.effect(
      AutoTestTriage,
      Effect.gen(function*() {
        const ai = yield* TeamAiService
        const runner = yield* BrowserRunner
        const monitors = yield* MonitorRepository
        const monitorService = yield* MonitorService
        const checks = yield* CheckRepository
        const runs = yield* AutoTestRunRepository
        const triages = yield* TriageRepository
        const versions = yield* ScriptVersionRepository
        const policy = yield* PolicyService
        const clock = yield* Clock
        const ids = yield* IdGenerator
        const secrets = yield* Effect.serviceOption(SecretStore)
        const blockPrivateNetwork = options.allowPrivateNetwork !== true

        const failureOf = (checkId: string) =>
          runs.findByCheckId(checkId).pipe(Effect.map(Option.flatMap((run) => {
            const failed = run.result.steps.flatMap((step) => step.actions).find((action) => action.status === "failed")
            return run.result.failedLine === undefined
              ? Option.none()
              : Option.some({ run, line: run.result.failedLine, error: failed?.error ?? "it failed." })
          })))

        /** Runs the repair agent on this failure. None if it couldn't run. */
        const triageNow = (monitor: Monitor & { readonly script: string }, result: CheckResult, recent: ReadonlyArray<CheckResult>) =>
          Effect.gen(function*() {
            const model = yield* ai.modelFor(monitor.teamId)
            const current = yield* failureOf(result.id)
            if (Option.isNone(current)) return Option.none<Triage>()
            const previous = recent.find((check) => check.id !== result.id && !check.success)
            const earlier = previous === undefined ? Option.none() : yield* failureOf(previous.id)
            const shotIndex = current.value.run.result.screenshots.findIndex((shot) => shot.name === "failure")
            const screenshot = shotIndex < 0 ? Option.none() : yield* runs.screenshot(result.id, shotIndex)
            const names = secrets._tag === "Some" ? (yield* secrets.value.list(monitor.teamId)).map((s) => s.name) : []
            const values = secrets._tag === "Some" ? yield* secrets.value.resolve(monitor.teamId, names) : new Map()
            const settings = monitor.autoTestSettings
            const runOptions = {
              ...(settings === undefined ? {} : { browser: settings.browser, device: settings.device, ...(settings.blockRequests === undefined ? {} : { blockRequests: settings.blockRequests }) }),
              secrets: values,
              blockPrivateNetwork,
            }
            const request: RepairRequest = {
              script: monitor.script,
              failedLine: current.value.line,
              error: current.value.error,
              ...(Option.isSome(screenshot) ? { screenshot: screenshot.value } : {}),
              ...(Option.isSome(earlier) ? { earlierFailure: { line: earlier.value.line, error: earlier.value.error } } : {}),
              secretNames: names,
              runOptions,
            }
            const repair = yield* repairAutoTest(request, () => Effect.void, TRIAGE_LIMITS).pipe(
              Effect.provideService(LanguageModel, model),
              Effect.provideService(BrowserRunner, runner),
            )

            // Auto-apply: only when opted in, and only after a second clean replay.
            let applied: Triage["applied"] = "no"
            if (repair.verdict === "fix" && repair.script !== undefined && settings?.autoApplyFixes === true) {
              const parsed = parseAutoTestScript(repair.script)
              const second = hasErrors(parsed) ? undefined : yield* runner.run(parsed.script, runOptions)
              const latest = yield* monitors.findById(monitor.id)
              if (second?.status === "passed" && Option.isSome(latest) && latest.value.script === monitor.script) {
                const now = yield* clock.now
                yield* monitors.update(new Monitor({ ...latest.value, script: repair.script, updatedAt: now }))
                yield* versions.append(monitor.id, repair.script, { kind: "ai" }, now, repair.explanation)
                applied = "auto"
              }
            }

            const triage: Triage = {
              id: yield* ids.generate,
              monitorId: monitor.id,
              checkId: result.id,
              createdAt: yield* clock.now,
              verdict: repair.verdict,
              explanation: repair.explanation,
              baseScript: monitor.script,
              ...(repair.script === undefined ? {} : { proposedScript: repair.script }),
              applied,
              model: repair.model,
              inputTokens: repair.usage.inputTokens,
              outputTokens: repair.usage.outputTokens,
            }
            yield* triages.save(triage)
            return Option.some(triage)
          }).pipe(
            // No provider, a provider or runner failure: the plain alert goes out instead.
            Effect.catchTags({
              AiNotConfigured: () => Effect.succeed(Option.none<Triage>()),
              ModelError: (error) => Effect.logWarning(`triage skipped monitor=${monitor.id}: ${error.message}`).pipe(Effect.as(Option.none<Triage>())),
              RunnerError: (error) => Effect.logWarning(`triage skipped monitor=${monitor.id}: ${error.message}`).pipe(Effect.as(Option.none<Triage>())),
            }),
          )

        return AutoTestTriage.of({
          forFailure: Effect.fn("AutoTestTriage.forFailure")(function*(monitor: Monitor, result: CheckResult) {
            if (monitor.kind !== "auto_test" || monitor.script === undefined || result.success) return Option.none()
            const script = monitor.script
            // Once per incident: an incident starts at the last passing check.
            const recent = yield* checks.listRecent(monitor.id, 50)
            const lastPass = recent.find((check) => check.success)
            const existing = yield* triages.latest(monitor.id)
            if (Option.isSome(existing) && (lastPass === undefined || existing.value.createdAt.epochMilliseconds > lastPass.checkedAt.epochMilliseconds)) {
              return existing
            }
            return yield* triageNow({ ...monitor, script } as Monitor & { readonly script: string }, result, recent)
          }),
          latest: Effect.fn("AutoTestTriage.latest")(function*(monitorId: string, actorUserId: string) {
            const found = yield* monitors.findById(monitorId)
            if (Option.isNone(found) || found.value.deletedAt !== undefined) return yield* new NotFound({ resource: "monitor", id: monitorId })
            yield* policy.require(found.value.teamId, actorUserId, "read")
            return yield* triages.latest(monitorId)
          }),
          apply: Effect.fn("AutoTestTriage.apply")(function*(monitorId: string, triageId: string, actorUserId: string) {
            const triage = yield* triages.findById(triageId)
            if (Option.isNone(triage) || triage.value.monitorId !== monitorId) return yield* new NotFound({ resource: "triage", id: triageId })
            const found = yield* monitors.findById(monitorId)
            if (Option.isNone(found) || found.value.deletedAt !== undefined) return yield* new NotFound({ resource: "monitor", id: monitorId })
            yield* policy.require(found.value.teamId, actorUserId, "write")
            const { proposedScript, verdict, applied, baseScript, explanation } = triage.value
            if (verdict !== "fix" || proposedScript === undefined) return yield* new ValidationError({ message: "This triage has no fix to apply." })
            if (applied !== "no") return yield* new Conflict({ message: "This fix has already been applied." })
            if (found.value.script !== baseScript) {
              return yield* new Conflict({ message: "The script has changed since this fix was suggested. Use Suggest a fix on the latest failed run instead." })
            }
            const updated = yield* monitorService.update(monitorId, {
              script: proposedScript,
              scriptVersion: { author: { kind: "ai", approvedByUserId: actorUserId }, note: explanation },
            }, actorUserId)
            yield* triages.save({ ...triage.value, applied: "approved" })
            return updated
          }),
        })
      }),
    )
}
