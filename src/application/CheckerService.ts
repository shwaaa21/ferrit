import { Cause, Context, DateTime, Duration, Effect, Layer } from "effect"
import * as Semaphore from "effect/Semaphore"
import { CheckResult, isSuccessStatus } from "../domain/CheckResult.ts"
import { Monitor, computeNextCheckAt, monitorKind, redactHeaders } from "../domain/Monitor.ts"
import { assertSafeUrl } from "../domain/SsrfGuard.ts"
import { CheckError, NotFound, RepositoryError, RunnerError, ValidationError } from "../domain/errors.ts"
import { parseAutoTestScript } from "../domain/autotest/parseAutoTestScript.ts"
import { summarizeResult } from "../domain/autotest/AutoTestResult.ts"
import { DEFAULT_AUTO_TEST_SETTINGS, secretNamesIn } from "../domain/autotest/AutoTestSettings.ts"
import { BrowserRunner } from "./autotest/BrowserRunner.ts"
import { AutoTestRunRepository } from "./autotest/AutoTestRunRepository.ts"
import { SecretStore } from "./secrets/SecretStore.ts"
import { CheckRepository } from "./CheckRepository.ts"
import { Clock } from "./Clock.ts"
import { HttpChecker } from "./HttpChecker.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"
import { AlertService } from "./AlertService.ts"
import { BrowserJobQueue } from "./jobs/BrowserJobQueue.ts"
import { PRIORITY_RUN_NOW, PRIORITY_SCHEDULED } from "../domain/jobs/BrowserJob.ts"

export interface CheckerOptions {
  /** Delay before the single NetworkError retry. 0 disables waiting (tests). */
  readonly retryDelayMs?: number | undefined
  /**
   * Stop auto tests reaching private and metadata addresses. Default true; set
   * false only for local development against sites on your own machine.
   */
  readonly blockPrivateNetwork?: boolean | undefined
  /** Record auto test runs and keep the video of failed ones. Default true. */
  readonly recordFailureVideos?: boolean | undefined
  /** How long Run now waits for a worker to finish an auto test. Default 6 minutes. */
  readonly runNowTimeoutMs?: number | undefined
}

const DEFAULT_RETRY_DELAY_MS = 500

export interface CheckLogInput {
  readonly monitorId: string
  readonly url: string
  readonly success: boolean
  readonly statusCode?: number | undefined
  readonly headers?: Readonly<Record<string, string>> | undefined
}

/** Single-line check summary with sensitive headers redacted. Never logs secrets. */
export const formatCheckLog = (input: CheckLogInput): string => {
  const headers = input.headers !== undefined ? redactHeaders(input.headers) : {}
  return `check monitor=${input.monitorId} url=${input.url} success=${String(input.success)} status=${
    input.statusCode ?? "-"
  } headers=${JSON.stringify(headers)}`
}

const jitteredDelay = (baseMs: number) =>
  baseMs <= 0
    ? Effect.void
    : Effect.sleep(Duration.millis(baseMs * (0.5 + Math.random())))

export class CheckerService extends Context.Service<CheckerService, {
  /**
   * Checks one monitor now and waits for the result. For auto tests, a
   * RunnerError means Ferrit's runner failed: nothing is recorded against the
   * monitored site.
   */
  readonly checkOne: (
    monitorId: string,
  ) => Effect.Effect<CheckResult, NotFound | ValidationError | RepositoryError | RunnerError>
  /**
   * Runs an auto test here, in this process's browser runner, and records the
   * result (status, alerts). What a browser worker does with a claimed job.
   */
  readonly runAutoTest: (
    monitorId: string,
  ) => Effect.Effect<CheckResult, NotFound | ValidationError | RepositoryError | RunnerError>
  /**
   * Checks every due monitor. HTTP checks run in turn and are counted in
   * `checked`; due auto tests are claimed (rescheduled) and, when there's a job
   * queue, queued for the browser workers, otherwise started here in the
   * background; either way counted in `autoTestsStarted`, so a slow auto test
   * never delays HTTP checks.
   */
  readonly tick: () => Effect.Effect<{ checked: number; autoTestsStarted: number }, NotFound | ValidationError | RepositoryError>
  readonly purgeOldResults: (olderThan: DateTime.Utc) => Effect.Effect<number, RepositoryError>
}>()("ferrit/CheckerService") {
  static readonly layerWithOptions = (options: CheckerOptions = {}) =>
    Layer.effect(
      CheckerService,
      Effect.gen(function*() {
        const monitors = yield* MonitorRepository
        const checks = yield* CheckRepository
        const http = yield* HttpChecker
        const clock = yield* Clock
        const ids = yield* IdGenerator
        const semaphore = yield* Semaphore.make(1)
        const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
        // Optional: when AlertService is present in the environment, evaluate
        // alert decisions after each check.
        const alertService = yield* Effect.serviceOption(AlertService)
        // Optional: auto tests need a browser runner, somewhere to keep
        // run details, and (for {{secret.*}}) the team's secrets.
        const browserRunner = yield* Effect.serviceOption(BrowserRunner)
        const autoTestRuns = yield* Effect.serviceOption(AutoTestRunRepository)
        const secretStore = yield* Effect.serviceOption(SecretStore)
        // Optional: with a job queue, auto tests run on browser workers (J5).
        const queue = yield* Effect.serviceOption(BrowserJobQueue)
        const runNowTimeoutMs = options.runNowTimeoutMs ?? 360_000
        const blockPrivateNetwork = options.blockPrivateNetwork ?? true
        // Background auto test runs belong to the checker's lifetime.
        const scope = yield* Effect.scope

        const runTransport = (
          monitor: Monitor,
        ): Effect.Effect<{ statusCode: number; latencyMs: number }, CheckError> => {
          const guarded = http.check({
            url: monitor.url,
            timeoutMs: monitor.timeoutMs,
            headers: monitor.headers,
          })
          const withTimeout = Effect.timeoutOrElse(guarded, {
            duration: Duration.millis(monitor.timeoutMs),
            orElse: () =>
              Effect.fail(
                new CheckError({
                  kind: "Timeout",
                  message: `Request timed out after ${monitor.timeoutMs}ms`,
                }),
              ),
          })
          const attempt = (retriesLeft: number): Effect.Effect<{ statusCode: number; latencyMs: number }, CheckError> =>
            Effect.catchTag(withTimeout, "CheckError", (error) =>
              error.kind === "NetworkError" && retriesLeft > 0
                ? Effect.andThen(jitteredDelay(retryDelayMs), attempt(retriesLeft - 1))
                : Effect.fail(error),
            )
          // One retry on network errors only; timeouts and DNS errors are not retried.
          return attempt(1)
        }

        /** After any check: update the monitor's status and schedule, then let alerting decide. */
        const recordOutcome = Effect.fn("CheckerService.recordOutcome")(function*(monitor: Monitor, result: CheckResult) {
          const now = yield* clock.now
          // Re-read it: an auto test can run for minutes, and its script may have
          // been edited (or fixed) meanwhile. Only the status fields change here.
          const latest = yield* monitors.findById(monitor.id)
          const current = latest._tag === "Some" ? latest.value : monitor
          yield* monitors.update(new Monitor({
            ...current,
            lastCheckAt: result.checkedAt,
            lastStatus: result.success ? ("up" as const) : ("down" as const),
            nextCheckAt: computeNextCheckAt(now, monitor.intervalMinutes),
            updatedAt: now,
          }))
          if (alertService._tag === "Some") {
            yield* alertService.value.evaluate(monitor, result).pipe(
              Effect.andThen(({ action, notifications }) =>
                Effect.logInfo(
                  `alert decision monitor=${monitor.id} action=${action} notifications=${notifications.length}`,
                )),
              Effect.catchTag("EmailError", (error) =>
                Effect.logWarning(`alert delivery failed monitor=${monitor.id} error=${error.message}`)),
              Effect.catchTag("RepositoryError", (error) =>
                Effect.logWarning(`alert evaluation failed monitor=${monitor.id} error=${error.message}`)),
              Effect.catch(() =>
                Effect.logWarning(`alert evaluation failed monitor=${monitor.id}`)),
            )
          }
        })

        /** Runs an auto test's script in the browser runner; the run's details are stored with the check. */
        const checkAutoTest = Effect.fn("CheckerService.checkAutoTest")(function*(monitor: Monitor) {
          if (browserRunner._tag === "None") {
            return yield* new ValidationError({ field: "kind", message: "This server can't run auto tests: no browser runner is configured." })
          }
          const parsed = parseAutoTestScript(monitor.script ?? "")
          const firstError = parsed.issues.find((issue) => issue.severity === "error")
          if (firstError !== undefined) return yield* new ValidationError({ field: "script", message: firstError.message })
          const settings = monitor.autoTestSettings ?? DEFAULT_AUTO_TEST_SETTINGS
          const secrets = secretStore._tag === "Some"
            ? yield* secretStore.value.resolve(monitor.teamId, secretNamesIn(monitor.script ?? ""))
            : new Map()
          const now = yield* clock.now
          const id = yield* ids.generate
          const run = yield* browserRunner.value.run(parsed.script, {
            browser: settings.browser,
            device: settings.device,
            actionTimeoutMs: monitor.timeoutMs,
            ...(settings.blockRequests !== undefined ? { blockRequests: settings.blockRequests } : {}),
            secrets,
            blockPrivateNetwork,
            // Kept only when the run fails, as evidence of what happened.
            recordVideo: options.recordFailureVideos ?? true,
          })
          const passed = run.status === "passed"
          const result = new CheckResult({
            id,
            monitorId: monitor.id,
            checkedAt: now,
            success: passed,
            latencyMs: Math.round(run.durationMs),
            ...(passed ? {} : { errorTag: "AutoTestFailed" as const, errorMessage: summarizeResult(run).slice(0, 1000) }),
          })
          yield* checks.insert(result)
          if (autoTestRuns._tag === "Some") yield* autoTestRuns.value.save(result.id, monitor.id, run)
          return result
        })

        const findMonitor = (monitorId: string) =>
          Effect.gen(function*() {
            const found = yield* monitors.findById(monitorId)
            if (found._tag === "None" || found.value.deletedAt !== undefined) {
              return yield* new NotFound({ resource: "monitor", id: monitorId })
            }
            return found.value
          })

        const runAutoTest = Effect.fn("CheckerService.runAutoTest")(function*(monitorId: string) {
          const monitor = yield* findMonitor(monitorId)
          const result = yield* checkAutoTest(monitor)
          yield* recordOutcome(monitor, result)
          yield* Effect.logInfo(`check monitor=${monitor.id} kind=auto_test success=${String(result.success)} durationMs=${result.latencyMs}`)
          return result
        })

        /** Run now on a worker: queue it ahead of scheduled runs and wait for the check it produces. */
        const runOnWorker = (monitor: Monitor, jobs: BrowserJobQueue["Service"]) =>
          Effect.gen(function*() {
            const job = yield* jobs.enqueue({ id: yield* ids.generate, kind: "auto_test_run", teamId: monitor.teamId, monitorId: monitor.id, priority: PRIORITY_RUN_NOW }, yield* clock.now)
            const deadline = Date.now() + runNowTimeoutMs
            while (Date.now() < deadline) {
              yield* Effect.sleep("500 millis")
              const current = yield* jobs.get(job.id)
              if (current._tag === "None") break
              if (current.value.status === "failed") return yield* new RunnerError({ message: current.value.error ?? "The browser worker couldn't run it." })
              const checkId = current.value.checkId
              if (current.value.status === "done" && checkId !== undefined) {
                const recent = yield* checks.listRecent(monitor.id, 10)
                const found = recent.find((check) => check.id === checkId)
                if (found !== undefined) return found
              }
            }
            return yield* new RunnerError({ message: "No browser worker picked it up in time. Is a worker running?" })
          })

        const checkOne = Effect.fn("CheckerService.checkOne")(function*(monitorId: string) {
          const monitor = yield* findMonitor(monitorId)
          if (monitorKind(monitor) === "auto_test") {
            return queue._tag === "Some" ? yield* runOnWorker(monitor, queue.value) : yield* runAutoTest(monitorId)
          }
          return yield* checkHttp(monitor)
        })

        /** A GET with the monitor's timeout, headers and expected status, retried once on network errors. */
        const checkHttp = Effect.fn("CheckerService.checkHttp")(function*(monitor: Monitor) {
          yield* assertSafeUrl(monitor.url)
          const now = yield* clock.now
          const started = Date.now()
          const id = yield* ids.generate
          const outcome = yield* runTransport(monitor).pipe(
            Effect.map((value) => ({ _tag: "Ok" as const, value })),
            Effect.catchTag("CheckError", (error) =>
              Effect.succeed({ _tag: "Err" as const, error })),
          )
          let result: CheckResult
          if (outcome._tag === "Ok") {
            const { statusCode, latencyMs } = outcome.value
            const success = isSuccessStatus(statusCode, monitor.expectedStatus)
            result = new CheckResult({
              id,
              monitorId: monitor.id,
              checkedAt: now,
              success,
              statusCode,
              latencyMs,
              ...(success
                ? {}
                : {
                    errorTag: "StatusMismatch" as const,
                    errorMessage: `Unexpected status ${statusCode}`,
                  }),
            })
          } else {
            result = new CheckResult({
              id,
              monitorId: monitor.id,
              checkedAt: now,
              success: false,
              latencyMs: Date.now() - started,
              errorTag: outcome.error.kind,
              errorMessage: outcome.error.message,
            })
          }
          yield* checks.insert(result)
          yield* recordOutcome(monitor, result)
          yield* Effect.logInfo(
            formatCheckLog({
              monitorId: monitor.id,
              url: monitor.url,
              success: result.success,
              statusCode: result.statusCode,
              headers: monitor.headers,
            }),
          )
          return result
        })

        const tick = Effect.fn("CheckerService.tick")(function*() {
          return yield* Semaphore.withPermits(semaphore, 1)(
            Effect.gen(function*() {
              const now = yield* clock.now
              const due = yield* monitors.listDue(now)
              let checked = 0
              let autoTestsStarted = 0
              for (const monitor of due) {
                if (monitorKind(monitor) === "auto_test") {
                  // Claim it first, so the next tick doesn't start it again while it runs.
                  yield* monitors.update(new Monitor({ ...monitor, nextCheckAt: computeNextCheckAt(now, monitor.intervalMinutes), updatedAt: now }))
                  if (queue._tag === "Some") {
                    yield* queue.value.enqueue({ id: yield* ids.generate, kind: "auto_test_run", teamId: monitor.teamId, monitorId: monitor.id, priority: PRIORITY_SCHEDULED }, now)
                    autoTestsStarted += 1
                    continue
                  }
                  if (browserRunner._tag === "None") {
                    yield* Effect.logWarning(`auto test=${monitor.id} skipped: no browser runner on this server`)
                    continue
                  }
                  yield* Effect.forkIn(
                    checkOne(monitor.id).pipe(
                      Effect.catch((error) => Effect.logWarning(`auto test=${monitor.id} not checked: ${error._tag}: ${"message" in error ? String(error.message) : ""}`)),
                    ),
                    scope,
                  )
                  autoTestsStarted += 1
                  continue
                }
                // One monitor's problem (a blocked URL, a database hiccup) must not stop the others being checked.
                const outcome = yield* Effect.exit(checkHttp(monitor))
                if (outcome._tag === "Failure") {
                  yield* Effect.logWarning(`monitor=${monitor.id} not checked: ${String(Cause.squash(outcome.cause))}`)
                  continue
                }
                checked += 1
              }
              return { checked, autoTestsStarted }
            }),
          )
        })

        const purgeOldResults = Effect.fn("CheckerService.purgeOldResults")(function*(
          olderThan: DateTime.Utc,
        ) {
          return yield* checks.purgeBefore(olderThan)
        })

        return CheckerService.of({ checkOne, runAutoTest, tick, purgeOldResults })
      }),
    )

  static readonly layer = CheckerService.layerWithOptions({})
}
