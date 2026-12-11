import { Context, DateTime, Effect, Exit, Layer, Option, Semaphore } from "effect"
import { summarizeResult, type AutoTestResult } from "../../domain/autotest/AutoTestResult.ts"
import { parseAutoTestScript } from "../../domain/autotest/parseAutoTestScript.ts"
import { MAX_SCRIPT_LENGTH, type Monitor } from "../../domain/Monitor.ts"
import {
  claimProblem,
  GUEST_RUN_TTL_MINUTES,
  GuestRunResult,
  newGuestRun,
} from "../../domain/demo/GuestRun.ts"
import {
  DemoBusy,
  DemoRateLimited,
  GuestRunNotClaimable,
  RunnerError,
  NotFound,
  ValidationError,
  type NotAuthorized,
  type QuotaExceeded,
  type RepositoryError,
} from "../../domain/errors.ts"
import { RateLimiter } from "../RateLimiter.ts"
import { DemoBrowserRunner } from "./DemoBrowserRunner.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { MonitorService } from "../MonitorService.ts"
import { TeamService } from "../TeamService.ts"
import { GuestRunRepository } from "./GuestRunRepository.ts"

// The /demo playground's server side: run a visitor's script once in a real
// browser, keep the result behind a single-use token, and — after they sign
// up — turn it into an auto test monitor in their first team.

export interface CreateDemoRunInput {
  readonly script: string
  /** The `ferrit_demo` visitor cookie value. */
  readonly visitorId: string
  /** Who is asking, for the rate limit: the client's address (see `clientAddress`). */
  readonly clientKey: string
}

export interface DemoRunView {
  readonly token: string
  readonly name: string
  readonly expiresAt: DateTime.Utc
  readonly result: GuestRunResult
}

export interface ClaimDemoRunInput {
  readonly token: string
  readonly visitorId: string
  readonly userId: string
  /** Default: the user's first team. */
  readonly teamId?: string | undefined
}

export interface DemoRunOptions {
  /** Let demo runs reach loopback and private addresses (local development and tests). Default false. */
  readonly allowPrivateNetwork?: boolean | undefined
  /**
   * Guest runs allowed at once. Further visitors get DemoBusy straight away
   * rather than queueing. Default: the demo runner's own slot count.
   */
  readonly maxConcurrentRuns?: number | undefined
  /** Runs one client address may start in an hour. Default 10. */
  readonly runsPerClientPerHour?: number | undefined
  /** Backstop for a run the runner fails to stop itself. Default: the run limit plus 15s. */
  readonly hardTimeoutMs?: number | undefined
}

/** Guest runs get tighter limits than saved monitors (BrowserRunner defaults: 15s / 30s / 2 min). */
export const DEMO_ACTION_TIMEOUT_MS = 10_000
export const DEMO_NAVIGATION_TIMEOUT_MS = 20_000
export const DEMO_RUN_TIMEOUT_MS = 60_000
export const DEFAULT_DEMO_RUNS_PER_CLIENT_PER_HOUR = 10
const HOUR_MS = 60 * 60 * 1000

const toGuestRunResult = (result: AutoTestResult): GuestRunResult => ({
  status: result.status,
  durationMs: result.durationMs,
  summary: summarizeResult(result),
  ...(result.browser !== undefined ? { browser: result.browser } : {}),
  ...(result.failedLine !== undefined ? { failedLine: result.failedLine } : {}),
  ...(result.finalUrl !== undefined ? { finalUrl: result.finalUrl } : {}),
  steps: result.steps.map((step) => ({
    line: step.line,
    ...(step.title !== undefined ? { title: step.title } : {}),
    status: step.status,
    actions: step.actions.map((action) => ({
      line: action.line,
      description: action.description,
      status: action.status,
      ...(action.error !== undefined ? { error: action.error } : {}),
    })),
  })),
})

const notClaimable = (reason: "expired" | "claimed" | "visitor"): GuestRunNotClaimable =>
  new GuestRunNotClaimable({
    reason,
    message: reason === "expired"
      ? "This run has expired. Run the test again to keep it."
      : reason === "claimed"
      ? "This run has already been claimed."
      : "This run belongs to a different browser. Run the test again here to keep it.",
  })

export class DemoRunService extends Context.Service<DemoRunService, {
  readonly createRun: (
    input: CreateDemoRunInput,
  ) => Effect.Effect<DemoRunView, ValidationError | DemoBusy | DemoRateLimited | RunnerError | RepositoryError>
  readonly claim: (
    input: ClaimDemoRunInput,
  ) => Effect.Effect<Monitor, ValidationError | NotFound | GuestRunNotClaimable | NotAuthorized | QuotaExceeded | RepositoryError>
}>()("ferrit/DemoRunService") {
  static readonly layer = (options: DemoRunOptions = {}) =>
    Layer.effect(
      DemoRunService,
      Effect.gen(function*() {
        const runs = yield* GuestRunRepository
        const monitors = yield* MonitorService
        const teams = yield* TeamService
        const clock = yield* Clock
        const ids = yield* IdGenerator
        // Guest runs have a runner of their own, so they never take a slot
        // saved monitors' scheduled runs are waiting for.
        const runner = yield* Effect.serviceOption(DemoBrowserRunner)
        const limiter = yield* RateLimiter
        const slotCount = options.maxConcurrentRuns ?? (runner._tag === "Some" ? runner.value.maxConcurrentRuns : 1)
        const slots = yield* Semaphore.make(Math.max(1, Math.floor(slotCount)))
        const clientRate = {
          limit: Math.max(1, Math.floor(options.runsPerClientPerHour ?? DEFAULT_DEMO_RUNS_PER_CLIENT_PER_HOUR)),
          windowMs: HOUR_MS,
        }
        const hardTimeoutMs = options.hardTimeoutMs ?? DEMO_RUN_TIMEOUT_MS + 15_000

        const createRun = Effect.fn("DemoRunService.createRun")(function*(input: CreateDemoRunInput) {
          const script = input.script
          if (input.visitorId.trim() === "") {
            return yield* new ValidationError({ field: "visitor", message: "The demo needs a browser cookie. Reload and try again." })
          }
          if (script.trim() === "") {
            return yield* new ValidationError({ field: "script", message: "Write an auto test first." })
          }
          if (script.length > MAX_SCRIPT_LENGTH) {
            return yield* new ValidationError({ field: "script", message: `Keep the test under ${MAX_SCRIPT_LENGTH} characters.` })
          }
          const parsed = parseAutoTestScript(script)
          const firstError = parsed.issues.find((issue) => issue.severity === "error")
          if (firstError !== undefined) {
            return yield* new ValidationError({ field: "script", message: firstError.message })
          }
          if (runner._tag === "None") {
            return yield* new ValidationError({ field: "kind", message: "This server can't run demo auto tests: no browser runner is configured." })
          }
          // Counted only once a slot is free and the browser is about to start:
          // a script that never ran, or a visitor turned away as busy, uses
          // none of the address's allowance.
          const limited = limiter.take(input.clientKey, clientRate).pipe(
            Effect.flatMap((decision) =>
              decision.allowed
                ? Effect.void
                : Effect.fail(new DemoRateLimited({
                  message: "You've run the demo a lot in the last hour. Try again later, or create an account to keep testing.",
                  retryAfterSeconds: Math.max(1, Math.ceil(decision.retryAfterMs / 1000)),
                }))
            ),
          )
          const run = runner.value.run(parsed.script, {
            blockPrivateNetwork: options.allowPrivateNetwork !== true,
            recordVideo: false,
            actionTimeoutMs: DEMO_ACTION_TIMEOUT_MS,
            navigationTimeoutMs: DEMO_NAVIGATION_TIMEOUT_MS,
            runTimeoutMs: DEMO_RUN_TIMEOUT_MS,
          }).pipe(
            Effect.timeoutOrElse({
              duration: `${hardTimeoutMs} millis`,
              orElse: () => Effect.fail(new RunnerError({ message: "The demo run took too long and was stopped." })),
            }),
          )
          const ran = yield* Semaphore.withPermitsIfAvailable(slots, 1)(Effect.andThen(limited, run))
          if (Option.isNone(ran)) {
            return yield* new DemoBusy({ message: "The demo is busy right now. Try again in a minute." })
          }
          const result = ran.value
          const now = yield* clock.now
          const guestRun = newGuestRun({
            id: yield* ids.generate,
            visitorId: input.visitorId,
            claimToken: yield* ids.generate,
            script,
            result: toGuestRunResult(result),
            createdAt: now,
            expiresAt: DateTime.add(now, { minutes: GUEST_RUN_TTL_MINUTES }),
          })
          yield* runs.create(guestRun)
          return { token: guestRun.claimToken, name: guestRun.name, expiresAt: guestRun.expiresAt, result: guestRun.result }
        })

        const claim = Effect.fn("DemoRunService.claim")(function*(input: ClaimDemoRunInput) {
          const token = input.token.trim()
          if (token === "") {
            return yield* new ValidationError({ field: "token", message: "A claim token is required." })
          }
          const found = yield* runs.findByClaimToken(token)
          if (Option.isNone(found)) {
            return yield* new NotFound({ resource: "guest_run", id: "claim" })
          }
          const run = found.value
          const now = yield* clock.now
          const problem = claimProblem(run, { now, visitorId: input.visitorId })
          if (problem !== undefined) return yield* notClaimable(problem)

          let teamId = input.teamId
          if (teamId === undefined) {
            const mine = yield* teams.listForUser(input.userId)
            const first = mine[0]
            if (first === undefined) {
              return yield* new ValidationError({ field: "teamId", message: "No team to save the test to. Create a team first." })
            }
            teamId = first.id
          }

          // Claim and create as one step. If the monitor isn't created (quota,
          // no access, or the request is interrupted, even right after the
          // claim), the run is given back so the visitor can try again instead
          // of losing it. Once the monitor exists the claim stands: releasing
          // then would let the same run make a second monitor.
          const monitor = yield* Effect.uninterruptibleMask((restore) =>
            Effect.gen(function*() {
              const claimed = yield* runs.claim({ claimToken: token, visitorId: input.visitorId, userId: input.userId, now })
              if (Option.isNone(claimed)) return yield* notClaimable("claimed")
              return yield* restore(monitors.create(
                {
                  teamId,
                  kind: "auto_test",
                  name: run.name,
                  script: run.script,
                  intervalMinutes: 15,
                },
                input.userId,
              )).pipe(
                Effect.onExit((exit) => Exit.isSuccess(exit) ? Effect.void : runs.release(run.id).pipe(Effect.ignore)),
              )
            })
          )

          // The monitor is what the visitor came for. A failure to note it on
          // the run is logged, not reported: the claim already stands, so a
          // retry would only say "claimed" and a fresh run would duplicate it.
          yield* runs.attachMonitor(run.id, monitor.id).pipe(
            Effect.catch((error) => Effect.logWarning(`demo claim: monitor ${monitor.id} created but not attached to run ${run.id} (${error.operation})`)),
          )
          return monitor
        })

        return { createRun, claim }
      }),
    )
}
