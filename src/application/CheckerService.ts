import { Context, DateTime, Duration, Effect, Layer } from "effect"
import * as Semaphore from "effect/Semaphore"
import { CheckResult, isSuccessStatus } from "../domain/CheckResult.ts"
import { Monitor, computeNextCheckAt, redactHeaders } from "../domain/Monitor.ts"
import { assertSafeUrl } from "../domain/SsrfGuard.ts"
import { CheckError, NotFound, RepositoryError, ValidationError } from "../domain/errors.ts"
import { CheckRepository } from "./CheckRepository.ts"
import { Clock } from "./Clock.ts"
import { HttpChecker } from "./HttpChecker.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"
import { AlertService } from "./AlertService.ts"

export interface CheckerOptions {
  /** Delay before the single NetworkError retry. 0 disables waiting (tests). */
  readonly retryDelayMs?: number | undefined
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
  readonly checkOne: (
    monitorId: string,
  ) => Effect.Effect<CheckResult, NotFound | ValidationError | RepositoryError>
  readonly tick: () => Effect.Effect<{ checked: number }, NotFound | ValidationError | RepositoryError>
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

        const checkOne = Effect.fn("CheckerService.checkOne")(function*(monitorId: string) {
          const found = yield* monitors.findById(monitorId)
          if (found._tag === "None" || found.value.deletedAt !== undefined) {
            return yield* new NotFound({ resource: "monitor", id: monitorId })
          }
          const monitor = found.value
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
          const updated = new Monitor({
            id: monitor.id,
            teamId: monitor.teamId,
            createdByUserId: monitor.createdByUserId,
            name: monitor.name,
            url: monitor.url,
            intervalMinutes: monitor.intervalMinutes,
            timeoutMs: monitor.timeoutMs,
            ...(monitor.expectedStatus !== undefined
              ? { expectedStatus: monitor.expectedStatus }
              : {}),
            ...(monitor.headers !== undefined ? { headers: { ...monitor.headers } } : {}),
            paused: monitor.paused,
            lastCheckAt: now,
            lastStatus: result.success ? ("up" as const) : ("down" as const),
            nextCheckAt: computeNextCheckAt(now, monitor.intervalMinutes),
            createdAt: monitor.createdAt,
            updatedAt: now,
          })
          yield* monitors.update(updated)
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
              for (const monitor of due) {
                yield* checkOne(monitor.id)
                checked += 1
              }
              return { checked }
            }),
          )
        })

        const purgeOldResults = Effect.fn("CheckerService.purgeOldResults")(function*(
          olderThan: DateTime.Utc,
        ) {
          return yield* checks.purgeBefore(olderThan)
        })

        return CheckerService.of({ checkOne, tick, purgeOldResults })
      }),
    )

  static readonly layer = CheckerService.layerWithOptions({})
}
