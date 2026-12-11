import { Context, DateTime, Effect, Layer, Option } from "effect"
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
  GuestRunNotClaimable,
  NotFound,
  ValidationError,
  type NotAuthorized,
  type QuotaExceeded,
  type RepositoryError,
  type RunnerError,
} from "../../domain/errors.ts"
import { BrowserRunner } from "../autotest/BrowserRunner.ts"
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
}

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
  ) => Effect.Effect<DemoRunView, ValidationError | RunnerError | RepositoryError>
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
        const runner = yield* Effect.serviceOption(BrowserRunner)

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
          const result = yield* runner.value.run(parsed.script, {
            blockPrivateNetwork: options.allowPrivateNetwork !== true,
            recordVideo: false,
          })
          const now = yield* clock.now
          const run = newGuestRun({
            id: yield* ids.generate,
            visitorId: input.visitorId,
            claimToken: yield* ids.generate,
            script,
            result: toGuestRunResult(result),
            createdAt: now,
            expiresAt: DateTime.add(now, { minutes: GUEST_RUN_TTL_MINUTES }),
          })
          yield* runs.create(run)
          return { token: run.claimToken, name: run.name, expiresAt: run.expiresAt, result: run.result }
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

          const claimed = yield* runs.claim({ claimToken: token, visitorId: input.visitorId, userId: input.userId, now })
          if (Option.isNone(claimed)) return yield* notClaimable("claimed")

          // If the monitor can't be created (quota, no access), give the run
          // back so the visitor can try again instead of losing it.
          const monitor = yield* monitors.create(
            {
              teamId,
              kind: "auto_test",
              name: run.name,
              script: run.script,
              intervalMinutes: 15,
            },
            input.userId,
          ).pipe(Effect.tapError(() => runs.release(run.id)))

          yield* runs.attachMonitor(run.id, monitor.id)
          return monitor
        })

        return { createRun, claim }
      }),
    )
}
