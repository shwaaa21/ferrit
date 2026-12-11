import { Cause, Context, DateTime, Duration, Effect, Fiber, Layer, Option } from "effect"
import { isBrowserName, isDevice, type BrowserName, type Device } from "../../domain/autotest/AutoTestSettings.ts"
import type { AiNotConfigured, ModelError, NotAuthorized, RepositoryError, RunnerError } from "../../domain/errors.ts"
import { Conflict, NotFound, ValidationError } from "../../domain/errors.ts"
import { isPrivateHost } from "../../domain/SsrfGuard.ts"
import { AutoTestRunRepository } from "../autotest/AutoTestRunRepository.ts"
import { BrowserRunner, type RunOptions } from "../autotest/BrowserRunner.ts"
import { CheckRepository } from "../CheckRepository.ts"
import { Clock } from "../Clock.ts"
import { IdGenerator } from "../IdGenerator.ts"
import { MonitorRepository } from "../MonitorRepository.ts"
import { PolicyService } from "../PolicyService.ts"
import { SecretStore } from "../secrets/SecretStore.ts"
import { authorAutoTest, runScriptAgent, type AuthoringEvent, type AuthoringResult } from "./authorAutoTest.ts"
import { AUTHORING_SYSTEM_PROMPT, AUTHORING_TOOLS } from "./authoringPrompt.ts"
import { parseAutoTestScript } from "../../domain/autotest/parseAutoTestScript.ts"
import { LanguageModel } from "./LanguageModel.ts"
import { repairAutoTest, type RepairResult } from "./repairAutoTest.ts"
import { TeamAiService } from "./TeamAiService.ts"

// AI work that takes minutes runs as a job: "Describe it" (docs/auto-tests.md
// §6.2) and "Suggest a fix" (§6.4). A job is started by a request, watched by
// polling its events, and can be stopped. Jobs live in this server's memory
// for an hour after they finish; the production worker (J5) will move them
// next to the browsers.

export type JobStatus = "running" | "finished" | "failed" | "stopped"
export type JobKind = "author" | "repair" | "tidy"

export interface JobEvent {
  readonly seq: number
  readonly at: string
  readonly event: AuthoringEvent
}

export interface AiJobView {
  readonly id: string
  readonly kind: JobKind
  readonly status: JobStatus
  readonly startedAt: string
  readonly finishedAt?: string
  /** Events after the `after` sequence number asked for. */
  readonly events: ReadonlyArray<JobEvent>
  /** Describe it: the script and how it went. */
  readonly result?: AuthoringResult
  /** Suggest a fix: the monitor, the script that failed, and the verdict. */
  readonly monitorId?: string
  readonly baseScript?: string
  readonly repair?: RepairResult
  /** Why it failed, in plain English, when `status` is failed. */
  readonly error?: { readonly tag: string; readonly message: string }
  /** The lines that passed so far, as a draft (also after Stop). */
  readonly draft: string
}

export interface StartAuthoring {
  readonly startUrl: string
  readonly goal: string
  readonly hints?: string
  readonly browser?: string
  readonly device?: string
}

export interface AiJobOptions {
  /** Let the agent visit private and loopback addresses (local development only). Default false. */
  readonly allowPrivateNetwork?: boolean
  /** Whole job. Default 15 minutes. */
  readonly jobTimeout?: Duration.Input
  /** How long a finished job stays readable. Default 1 hour. */
  readonly keepFinishedFor?: Duration.Input
}

export const MAX_GOAL_LENGTH = 2000
export const MAX_HINTS_LENGTH = 2000

interface Job {
  readonly id: string
  readonly teamId: string
  readonly kind: JobKind
  readonly startedAt: DateTime.Utc
  readonly monitorId?: string
  readonly baseScript?: string
  status: JobStatus
  finishedAt?: DateTime.Utc
  readonly events: Array<JobEvent>
  result?: AuthoringResult
  repair?: RepairResult
  error?: { readonly tag: string; readonly message: string }
  fiber?: Fiber.Fiber<void>
}

const draftOf = (job: Job): string =>
  job.events.flatMap((e) => (e.event._tag === "LinePassed" ? [e.event.line] : [])).join("\n")

/** Replay screenshots stay on the server: a view is polled every second. */
const withoutShots = <R extends { readonly replay?: { readonly screenshots: ReadonlyArray<unknown> } }>(result: R): R =>
  result.replay === undefined ? result : { ...result, replay: { ...result.replay, screenshots: [] } }

const toView = (job: Job, after: number): AiJobView => ({
  id: job.id,
  kind: job.kind,
  status: job.status,
  startedAt: DateTime.formatIso(job.startedAt),
  ...(job.finishedAt === undefined ? {} : { finishedAt: DateTime.formatIso(job.finishedAt) }),
  events: job.events.filter((e) => e.seq > after),
  ...(job.result === undefined ? {} : { result: withoutShots(job.result) }),
  ...(job.monitorId === undefined ? {} : { monitorId: job.monitorId }),
  ...(job.baseScript === undefined ? {} : { baseScript: job.baseScript }),
  ...(job.repair === undefined ? {} : { repair: withoutShots(job.repair) }),
  ...(job.error === undefined ? {} : { error: job.error }),
  draft: draftOf(job),
})

const describeFailure = (cause: Cause.Cause<unknown>): { readonly tag: string; readonly message: string } => {
  const error = Cause.squash(cause)
  if (typeof error === "object" && error !== null && "_tag" in error) {
    const tag = String((error as { _tag: unknown })._tag)
    const message = "message" in error && typeof error.message === "string" && tag !== "RepositoryError" ? error.message : "Something went wrong."
    return { tag, message }
  }
  return { tag: "InternalError", message: "Something went wrong." }
}

/** The first message for tidying a recording. The fixed instructions stay in the authoring prompt, so its cache is shared. */
const tidyBrief = (draft: string, secretNames: ReadonlyArray<string>): string =>
  [
    "A person recorded this auto test by clicking through the site. Tidy it into a good auto test without changing what it does:",
    "- Group the lines into named steps with # headings.",
    "- Add the expectations a reviewer would want after important moments (a page loaded, an item added, signed in).",
    "- Where a sign-up form got a made-up email, name or number, use {{random.email}}, {{random.text}} or {{random.number}} so each run is fresh. Keep the values used to log in.",
    "- Remove accidental clicks and lines that don't help reach the goal.",
    "- Keep every {{secret.NAME}} exactly as it is.",
    "",
    secretNames.length === 0 ? "Team secrets: none." : `Team secrets: ${secretNames.map((n) => `{{secret.${n}}}`).join(", ")}.`,
    "",
    "The recorded draft:",
    draft,
    "",
    "The browser is on a blank page. Check anything you're unsure of with run_line, then call submit_script; it is replayed from a fresh browser.",
  ].join("\n")

type StartError = ValidationError | Conflict | AiNotConfigured | ModelError | NotAuthorized | NotFound | RepositoryError

export class AiJobService extends Context.Service<AiJobService, {
  /** Starts the "Describe it" agent for a team. Fails at once if the team has no AI provider or the input is wrong. */
  readonly startAuthoring: (teamId: string, input: StartAuthoring, actorUserId: string) => Effect.Effect<AiJobView, StartError>
  /** Tidies a recorded draft (docs/auto-tests.md §6.3): steps, expectations, fresh values; replayed before it's offered. */
  readonly startTidy: (teamId: string, draft: string, actorUserId: string, settings?: { readonly browser?: string; readonly device?: string }) => Effect.Effect<AiJobView, StartError>
  /** Starts "Suggest a fix" for an auto test's failed run: the given check, or its latest failure. */
  readonly startRepair: (monitorId: string, actorUserId: string, checkId?: string) => Effect.Effect<AiJobView, StartError>
  /** The job and its events after `after` (0 for all). */
  readonly get: (jobId: string, actorUserId: string, after?: number) => Effect.Effect<AiJobView, NotFound | NotAuthorized | RepositoryError>
  /** Stops a running job; what passed so far stays available as a draft. */
  readonly stop: (jobId: string, actorUserId: string) => Effect.Effect<AiJobView, NotFound | NotAuthorized | RepositoryError>
}>()("ferrit/AiJobService") {
  static readonly layerWithOptions = (options: AiJobOptions = {}) =>
    Layer.effect(
      AiJobService,
      Effect.gen(function*() {
        const ai = yield* TeamAiService
        const runner = yield* BrowserRunner
        const policy = yield* PolicyService
        const clock = yield* Clock
        const ids = yield* IdGenerator
        const secrets = yield* Effect.serviceOption(SecretStore)
        const monitors = yield* Effect.serviceOption(MonitorRepository)
        const checks = yield* Effect.serviceOption(CheckRepository)
        const runs = yield* Effect.serviceOption(AutoTestRunRepository)
        const scope = yield* Effect.scope
        const jobs = new Map<string, Job>()
        const keepFor = Duration.fromInputUnsafe(options.keepFinishedFor ?? "1 hour")
        const timeout = Duration.fromInputUnsafe(options.jobTimeout ?? "15 minutes")
        const blockPrivateNetwork = options.allowPrivateNetwork !== true

        const sweep = Effect.gen(function*() {
          const now = yield* clock.now
          for (const [id, job] of jobs) {
            if (job.finishedAt !== undefined && Duration.toMillis(DateTime.distance(job.finishedAt, now)) > Duration.toMillis(keepFor)) jobs.delete(id)
          }
        })

        const finish = (job: Job, status: JobStatus, patch: Partial<Pick<Job, "result" | "repair" | "error">>) =>
          Effect.gen(function*() {
            if (job.status !== "running") return
            job.status = status
            job.finishedAt = yield* clock.now
            if (patch.result !== undefined) job.result = patch.result
            if (patch.repair !== undefined) job.repair = patch.repair
            if (patch.error !== undefined) job.error = patch.error
          })

        const find = (jobId: string, actorUserId: string) =>
          Effect.gen(function*() {
            yield* sweep
            const job = jobs.get(jobId)
            if (job === undefined) return yield* new NotFound({ resource: "job", id: jobId })
            yield* policy.require(job.teamId, actorUserId, "read")
            return job
          })

        /** One job per team at a time: they share the team's runner slot and key. */
        const ensureIdle = (teamId: string) =>
          [...jobs.values()].some((job) => job.teamId === teamId && job.status === "running")
            ? Effect.fail(new Conflict({ message: "Your team's AI is already working on something. Wait for it to finish, or stop it." }))
            : Effect.void

        const secretsFor = (teamId: string) =>
          Effect.gen(function*() {
            if (secrets._tag === "None") return { names: [] as ReadonlyArray<string>, values: new Map() as NonNullable<RunOptions["secrets"]> }
            const names = (yield* secrets.value.list(teamId)).map((s) => s.name)
            return { names, values: yield* secrets.value.resolve(teamId, names) }
          })

        /** Runs `work` in the background as a new job, with the team's model. */
        const launch = <A>(
          base: Pick<Job, "teamId" | "kind"> & Partial<Pick<Job, "monitorId" | "baseScript">>,
          work: (emit: (event: AuthoringEvent) => Effect.Effect<void>) => Effect.Effect<A, ModelError | RunnerError, LanguageModel | BrowserRunner>,
          done: (job: Job, value: A) => Effect.Effect<void>,
        ) =>
          Effect.gen(function*() {
            const model = yield* ai.modelFor(base.teamId)
            const job: Job = { ...base, id: yield* ids.generate, startedAt: yield* clock.now, status: "running", events: [] }
            jobs.set(job.id, job)
            const emit = (event: AuthoringEvent) =>
              Effect.gen(function*() {
                job.events.push({ seq: job.events.length + 1, at: DateTime.formatIso(yield* clock.now), event })
              })
            const fiber = work(emit).pipe(
              Effect.provideService(LanguageModel, model),
              Effect.provideService(BrowserRunner, runner),
              Effect.timeoutOption(timeout),
              Effect.flatMap((outcome) =>
                Option.isSome(outcome)
                  ? done(job, outcome.value)
                  : finish(job, "failed", { error: { tag: "Timeout", message: `Stopped after ${Duration.format(timeout)}: it took too long.` } })
              ),
              Effect.catchCause((cause) => Cause.hasInterruptsOnly(cause) ? Effect.void : finish(job, "failed", { error: describeFailure(cause) })),
              Effect.onInterrupt(() => finish(job, "stopped", {})),
            )
            job.fiber = yield* Effect.forkIn(fiber, scope)
            return toView(job, 0)
          })

        return AiJobService.of({
          startAuthoring: Effect.fn("AiJobService.startAuthoring")(function*(teamId: string, input: StartAuthoring, actorUserId: string) {
            yield* policy.require(teamId, actorUserId, "write")
            yield* sweep
            let start: URL
            try {
              start = new URL(input.startUrl.trim())
            } catch {
              return yield* new ValidationError({ field: "startUrl", message: "Enter the page to start on, e.g. https://shop.example.com." })
            }
            if (start.protocol !== "https:" && start.protocol !== "http:") {
              return yield* new ValidationError({ field: "startUrl", message: "The start page must use https:// or http://." })
            }
            if (blockPrivateNetwork && isPrivateHost(start.hostname)) {
              return yield* new ValidationError({ field: "startUrl", message: "Auto tests can't visit private network addresses." })
            }
            const goal = input.goal.trim()
            if (goal.length < 5) return yield* new ValidationError({ field: "goal", message: "Describe what the auto test should do, e.g. search for shoes and add a pair to the basket." })
            if (goal.length > MAX_GOAL_LENGTH) return yield* new ValidationError({ field: "goal", message: `Keep the goal under ${MAX_GOAL_LENGTH} characters.` })
            const hints = input.hints?.trim() ?? ""
            if (hints.length > MAX_HINTS_LENGTH) return yield* new ValidationError({ field: "hints", message: `Keep the hints under ${MAX_HINTS_LENGTH} characters.` })
            const browser: BrowserName = input.browser !== undefined && isBrowserName(input.browser) ? input.browser : "chromium"
            const device: Device = input.device !== undefined && isDevice(input.device) ? input.device : "desktop"
            if (!runner.browsers.includes(browser)) return yield* new ValidationError({ field: "browser", message: `This server doesn't run ${browser}.` })
            yield* ensureIdle(teamId)
            const team = yield* secretsFor(teamId)
            return yield* launch(
              { teamId, kind: "author" },
              (emit) =>
                authorAutoTest({
                  startUrl: start.toString(),
                  goal,
                  ...(hints === "" ? {} : { hints }),
                  secretNames: team.names,
                  runOptions: { browser, device, secrets: team.values, blockPrivateNetwork },
                }, emit),
              (job, result) => finish(job, "finished", { result }),
            )
          }),
          startTidy: Effect.fn("AiJobService.startTidy")(function*(teamId: string, draft: string, actorUserId: string, settings: { readonly browser?: string; readonly device?: string } = {}) {
            yield* policy.require(teamId, actorUserId, "write")
            yield* sweep
            const trimmed = draft.trim()
            const first = parseAutoTestScript(trimmed).script.steps[0]?.actions[0]
            if (trimmed.length > 20_000 || first?._tag !== "GoTo" || !/^https?:\/\//i.test(first.url)) {
              return yield* new ValidationError({ field: "draft", message: "Record something first: the draft must start with a Go to." })
            }
            const browser: BrowserName = settings.browser !== undefined && isBrowserName(settings.browser) ? settings.browser : "chromium"
            const device: Device = settings.device !== undefined && isDevice(settings.device) ? settings.device : "desktop"
            yield* ensureIdle(teamId)
            const team = yield* secretsFor(teamId)
            const startUrl = first.url
            return yield* launch(
              { teamId, kind: "tidy" },
              (emit) =>
                runScriptAgent({
                  system: AUTHORING_SYSTEM_PROMPT,
                  tools: AUTHORING_TOOLS,
                  startUrl,
                  runOptions: { browser, device, secrets: team.values, blockPrivateNetwork },
                  brief: () => tidyBrief(trimmed, team.names),
                  submitTool: "submit_script",
                  stopTool: "give_up",
                }, emit),
              (job, result) => finish(job, "finished", { result }),
            )
          }),
          startRepair: Effect.fn("AiJobService.startRepair")(function*(monitorId: string, actorUserId: string, checkId?: string) {
            if (monitors._tag === "None" || checks._tag === "None" || runs._tag === "None") {
              return yield* new ValidationError({ message: "Fix suggestions aren't available on this server." })
            }
            const found = yield* monitors.value.findById(monitorId)
            if (Option.isNone(found) || found.value.deletedAt !== undefined) return yield* new NotFound({ resource: "monitor", id: monitorId })
            const monitor = found.value
            yield* policy.require(monitor.teamId, actorUserId, "write")
            yield* sweep
            if (monitor.kind !== "auto_test" || monitor.script === undefined) {
              return yield* new ValidationError({ message: "Only auto tests can get fix suggestions." })
            }
            const failedCheckId = checkId ?? (yield* checks.value.listRecent(monitorId, 20)).find((check) => !check.success)?.id
            const run = failedCheckId === undefined ? Option.none() : yield* runs.value.findByCheckId(failedCheckId)
            if (Option.isNone(run) || run.value.monitorId !== monitorId || run.value.result.status !== "failed" || run.value.result.failedLine === undefined) {
              return yield* new ValidationError({ message: "There's no failed run of this auto test to fix." })
            }
            const failedLine = run.value.result.failedLine
            const failure = run.value.result.steps.flatMap((step) => step.actions).find((action) => action.status === "failed")
            const shotIndex = run.value.result.screenshots.findIndex((shot) => shot.name === "failure")
            const screenshot = shotIndex < 0 ? Option.none() : yield* runs.value.screenshot(run.value.checkId, shotIndex)
            yield* ensureIdle(monitor.teamId)
            const team = yield* secretsFor(monitor.teamId)
            const script = monitor.script
            const settings = monitor.autoTestSettings
            return yield* launch(
              { teamId: monitor.teamId, kind: "repair", monitorId, baseScript: script },
              (emit) =>
                repairAutoTest({
                  script,
                  failedLine,
                  error: failure?.error ?? "it failed.",
                  ...(Option.isSome(screenshot) ? { screenshot: screenshot.value } : {}),
                  secretNames: team.names,
                  runOptions: {
                    ...(settings === undefined ? {} : { browser: settings.browser, device: settings.device, ...(settings.blockRequests === undefined ? {} : { blockRequests: settings.blockRequests }) }),
                    secrets: team.values,
                    blockPrivateNetwork,
                  },
                }, emit),
              (job, repair) => finish(job, "finished", { repair }),
            )
          }),
          get: Effect.fn("AiJobService.get")(function*(jobId: string, actorUserId: string, after = 0) {
            return toView(yield* find(jobId, actorUserId), after)
          }),
          stop: Effect.fn("AiJobService.stop")(function*(jobId: string, actorUserId: string) {
            const job = yield* find(jobId, actorUserId)
            yield* policy.require(job.teamId, actorUserId, "write")
            if (job.status === "running" && job.fiber !== undefined) yield* Fiber.interrupt(job.fiber)
            yield* finish(job, "stopped", {})
            return toView(job, 0)
          }),
        })
      }),
    )

  static readonly layer = AiJobService.layerWithOptions({})
}
