import { Context, DateTime, Duration, Effect, Fiber, Layer, Option, Schedule } from "effect"
import type { AutoTestTriage as Triage } from "../domain/autotest/ScriptHistory.ts"
import { changedLines, diffLines } from "../domain/autotest/diffLines.ts"
import { AutoTestTriage } from "./ai/AutoTestTriage.ts"
import { AlertChannel, validateAlertRecipients } from "../domain/AlertChannel.ts"
import type { Monitor } from "../domain/Monitor.ts"
import type { AlertAction } from "../domain/AlertPolicy.ts"
import { evaluateAlert } from "../domain/AlertPolicy.ts"
import { AlertNotification } from "../domain/AlertNotification.ts"
import type { CheckResult } from "../domain/CheckResult.ts"
import {
  EmailError,
  NotFound,
  NotAuthorized,
  RepositoryError,
  ValidationError,
} from "../domain/errors.ts"
import { AlertChannelRepository } from "./AlertChannelRepository.ts"
import { AlertNotificationRepository } from "./AlertNotificationRepository.ts"
import { Clock } from "./Clock.ts"
import type { EmailMessage } from "./EmailService.ts"
import { EmailService } from "./EmailService.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"
import { PolicyService } from "./PolicyService.ts"

export interface UpdateRecipientsInput {
  readonly monitorId: string
  readonly emails: ReadonlyArray<string>
}

export interface AlertActionResult {
  readonly action: AlertAction
  readonly notifications: ReadonlyArray<AlertNotification>
}

export interface AlertServiceOptions {
  /** Retry policy for transient email delivery failures. Defaults to exponential backoff. */
  readonly retrySchedule?: Schedule.Schedule<unknown, EmailError, never, never> | undefined
  /**
   * How long a down alert for an auto test may wait for the AI triage
   * (docs/auto-tests.md §6.4a). After that the plain alert goes out and the
   * verdict follows as an update. Default 2 minutes.
   */
  readonly triageWait?: Duration.Input | undefined
}

/** Max send attempts (initial + retries) for a single delivery. */
const MAX_EMAIL_ATTEMPTS = 3

const DEFAULT_RETRY_SCHEDULE = Schedule.exponential("500 millis", 2)

const alertHost = (monitor: Monitor): string => new URL(monitor.url).host

export const buildAlertEmail = (
  monitor: Monitor,
  kind: "down" | "recovery",
  from: DateTime.Utc,
  reason?: string | undefined,
): EmailMessage => {
  const subject = kind === "down"
    ? `[Ferrit] ${alertHost(monitor)} is down`
    : `[Ferrit] ${alertHost(monitor)} is back up`
  const body = [
    `Ferrit alert for ${monitor.name}`,
    "",
    `URL: ${monitor.url}`,
    `Time: ${DateTime.toDateUtc(from).toISOString()}`,
    kind === "down" ? "Status: DOWN" : "Status: UP",
    ...(reason !== undefined ? [`Reason: ${reason}`] : []),
    "",
    `View on dashboard: /monitors/${monitor.id}`,
  ].join("\n")
  return { to: [], subject, body }
}

const diffText = (before: string, after: string): ReadonlyArray<string> =>
  changedLines(diffLines(before, after)).map((line) => `${line.kind === "added" ? "+ " : line.kind === "removed" ? "- " : "  "}${line.text}`)

/** What the triage adds to an auto test's alert: the verdict, and the fix as a diff with what to do. */
export const triageLines = (monitor: Monitor, triage: Triage): ReadonlyArray<string> => {
  const page = `/monitors/${monitor.id}`
  if (triage.verdict === "site_broken") {
    return ["The site looks broken, not the auto test:", triage.explanation]
  }
  if (triage.verdict === "unclear" || triage.proposedScript === undefined) return []
  const diff = diffText(triage.baseScript, triage.proposedScript)
  if (triage.applied === "auto") {
    return [
      "The site changed, so Ferrit updated the auto test (the fix passed two test runs):",
      triage.explanation,
      "",
      ...diff,
      "",
      `Undo: ${page}?tab=script`,
    ]
  }
  return [
    "This failed because the site changed, not because it's down:",
    triage.explanation,
    "A fix passed a test run:",
    "",
    ...diff,
    "",
    `Apply fix or review: ${page}`,
  ]
}

export const buildAutoTestAlertEmail = (monitor: Monitor, at: DateTime.Utc, reason: string | undefined, triage: Triage | undefined): EmailMessage => {
  const drift = triage !== undefined && triage.verdict === "fix"
  const subject = triage === undefined || triage.verdict === "unclear"
    ? `[Ferrit] ${monitor.name} is failing`
    : drift
    ? triage.applied === "auto" ? `[Ferrit] ${monitor.name}: the site changed, fix applied` : `[Ferrit] ${monitor.name}: the site changed, fix ready`
    : `[Ferrit] ${monitor.name}: the site looks broken`
  const body = [
    `Ferrit alert for the auto test ${monitor.name}`,
    "",
    `Time: ${DateTime.toDateUtc(at).toISOString()}`,
    ...(reason === undefined ? [] : [`Failure: ${reason}`]),
    ...(triage === undefined ? [] : ["", ...triageLines(monitor, triage)]),
    "",
    `View on dashboard: /monitors/${monitor.id}`,
  ].join("\n")
  return { to: [], subject, body }
}

/** The follow-up when the triage finished after the alert went out. Undefined when it adds nothing. */
export const buildTriageUpdateEmail = (monitor: Monitor, triage: Triage): EmailMessage | undefined => {
  const lines = triageLines(monitor, triage)
  if (lines.length === 0) return undefined
  return {
    to: [],
    subject: `[Ferrit] Update on ${monitor.name}`,
    body: [`Update on the auto test ${monitor.name}`, "", ...lines, "", `View on dashboard: /monitors/${monitor.id}`].join("\n"),
  }
}

export class AlertService extends Context.Service<AlertService, {
  readonly updateRecipients: (
    input: UpdateRecipientsInput,
    actorUserId: string,
  ) => Effect.Effect<ReadonlyArray<AlertChannel>, ValidationError | NotFound | NotAuthorized | RepositoryError>
  readonly listRecipients: (
    monitorId: string,
    actorUserId: string,
  ) => Effect.Effect<ReadonlyArray<AlertChannel>, NotFound | NotAuthorized | RepositoryError>
  readonly evaluate: (
    monitor: Monitor,
    result: CheckResult,
  ) => Effect.Effect<AlertActionResult, EmailError | RepositoryError>
  readonly listHistory: (
    monitorId: string,
    actorUserId: string,
    limit: number,
  ) => Effect.Effect<ReadonlyArray<AlertNotification>, NotFound | NotAuthorized | RepositoryError>
}>()("ferrit/AlertService") {
  static readonly layerWithOptions = (options: AlertServiceOptions = {}) =>
    Layer.effect(
      AlertService,
      Effect.gen(function*() {
        const monitors = yield* MonitorRepository
        const channelRepo = yield* AlertChannelRepository
        const notificationRepo = yield* AlertNotificationRepository
        const email = yield* EmailService
        const policy = yield* PolicyService
        const clock = yield* Clock
        const ids = yield* IdGenerator
        const retrySchedule = options.retrySchedule ?? DEFAULT_RETRY_SCHEDULE
        // Optional: AI triage of auto tests before their down alert (J9).
        const triage = yield* Effect.serviceOption(AutoTestTriage)
        const triageWait = Duration.fromInputUnsafe(options.triageWait ?? "2 minutes")
        // Follow-up emails outlive the check that started them.
        const scope = yield* Effect.scope

        const attempt = (message: EmailMessage) =>
          Effect.retry(
            email.send(message),
            {
              schedule: retrySchedule,
              times: MAX_EMAIL_ATTEMPTS - 1,
              while: (e: EmailError) => e.retryable,
            },
          ).pipe(
            Effect.map(() => ({ tag: "sent" as const })),
            Effect.catch((error) =>
              Effect.succeed({
                tag: "failed" as const,
                message: error?.message ?? "Email delivery failed",
              })),
          )

        const updateRecipients = Effect.fn("AlertService.updateRecipients")(function*(
          input: UpdateRecipientsInput,
          actorUserId: string,
        ) {
          const opt = yield* monitors.findById(input.monitorId)
          if (opt._tag === "None" || opt.value.deletedAt !== undefined) {
            return yield* new NotFound({ resource: "monitor", id: input.monitorId })
          }
          yield* policy.require(opt.value.teamId, actorUserId, "write")
          const emails = yield* validateAlertRecipients(input.emails)
          const now = yield* clock.now
          const persisted: Array<AlertChannel> = []
          for (const recipient of emails) {
            persisted.push(
              new AlertChannel({
                id: yield* ids.generate,
                monitorId: input.monitorId,
                email: recipient,
                createdAt: now,
              }),
            )
          }
          return yield* channelRepo.replaceAll(input.monitorId, persisted)
        })

        const evaluate = Effect.fn("AlertService.evaluate")(function*(
          monitor: Monitor,
          result: CheckResult,
        ) {
          const recipients = yield* channelRepo.listByMonitorId(monitor.id)
          if (recipients.length === 0) {
            return { action: "none" as const, notifications: [] as ReadonlyArray<AlertNotification> }
          }
          const lastDown = yield* notificationRepo.findLastDownSent(monitor.id)
          const previousSuccess = monitor.lastStatus === undefined
            ? undefined
            : monitor.lastStatus === "up"
          const action = evaluateAlert({
            paused: monitor.paused,
            previousSuccess,
            currentSuccess: result.success,
            lastDownSentAt: lastDown._tag === "Some" ? lastDown.value.sentAt : undefined,
            now: result.checkedAt,
          })
          if (action === "none") {
            return { action, notifications: [] as ReadonlyArray<AlertNotification> }
          }
          // An auto test's first down alert waits (briefly) for the AI's verdict.
          let verdict: Triage | undefined
          let pending: Fiber.Fiber<Option.Option<Triage>, RepositoryError> | undefined
          if (action === "down" && monitor.kind === "auto_test" && triage._tag === "Some") {
            const fiber = yield* Effect.forkIn(triage.value.forFailure(monitor, result), scope)
            const waited = yield* Fiber.join(fiber).pipe(Effect.timeoutOption(triageWait), Effect.catchTag("RepositoryError", () => Effect.succeed(Option.some(Option.none<Triage>()))))
            if (Option.isSome(waited)) verdict = Option.getOrUndefined(waited.value)
            else pending = fiber
          }
          const recorded: Array<AlertNotification> = []
          for (const channel of recipients) {
            if (action === "throttled") {
              recorded.push(
                new AlertNotification({
                  id: yield* ids.generate,
                  monitorId: monitor.id,
                  kind: "down",
                  recipient: channel.email,
                  status: "throttled",
                  sentAt: result.checkedAt,
                }),
              )
              continue
            }
            const kind = action === "down" ? ("down" as const) : ("recovery" as const)
            const reason = result.success ? undefined : result.errorMessage
            const message = kind === "down" && monitor.kind === "auto_test"
              ? buildAutoTestAlertEmail(monitor, result.checkedAt, reason, verdict)
              : buildAlertEmail(monitor, kind, result.checkedAt, reason)
            const outcome = yield* attempt({ ...message, to: [channel.email] })
            recorded.push(
              new AlertNotification({
                id: yield* ids.generate,
                monitorId: monitor.id,
                kind,
                recipient: channel.email,
                status: outcome.tag === "sent" ? ("sent" as const) : ("failed" as const),
                sentAt: result.checkedAt,
                ...(outcome.tag === "failed" ? { error: outcome.message } : {}),
              }),
            )
          }
          for (const notification of recorded) {
            yield* notificationRepo.create(notification)
          }
          if (pending !== undefined) {
            // The triage took longer than the alert could wait: its verdict follows as an update.
            const followUp = Fiber.join(pending).pipe(
              Effect.flatMap((done) => {
                const update = Option.isSome(done) ? buildTriageUpdateEmail(monitor, done.value) : undefined
                if (update === undefined) return Effect.void
                return Effect.forEach(recipients, (channel) =>
                  Effect.gen(function*() {
                    const outcome = yield* attempt({ ...update, to: [channel.email] })
                    yield* notificationRepo.create(new AlertNotification({
                      id: yield* ids.generate,
                      monitorId: monitor.id,
                      kind: "update",
                      recipient: channel.email,
                      status: outcome.tag === "sent" ? "sent" : "failed",
                      sentAt: yield* clock.now,
                      ...(outcome.tag === "failed" ? { error: outcome.message } : {}),
                    }))
                  }), { discard: true })
              }),
              Effect.catch((error) => Effect.logWarning(`triage follow-up failed monitor=${monitor.id}`, error)),
            )
            yield* Effect.forkIn(followUp, scope)
          }
          const firstFailure = recorded.find((n) => n.status === "failed")
          if (firstFailure !== undefined) {
            return yield* new EmailError({
              kind: "ProviderError",
              message: firstFailure.error ?? "Email delivery failed",
              retryable: true,
            })
          }
          return { action, notifications: recorded }
        })

        const listHistory = Effect.fn("AlertService.listHistory")(function*(
          monitorId: string,
          actorUserId: string,
          limit: number,
        ) {
          const opt = yield* monitors.findById(monitorId)
          if (opt._tag === "None" || opt.value.deletedAt !== undefined) {
            return yield* new NotFound({ resource: "monitor", id: monitorId })
          }
          yield* policy.require(opt.value.teamId, actorUserId, "read")
          return yield* notificationRepo.listByMonitorId(monitorId, limit)
        })

        const listRecipients = Effect.fn("AlertService.listRecipients")(function*(monitorId: string, actorUserId: string) {
          const opt = yield* monitors.findById(monitorId)
          if (opt._tag === "None" || opt.value.deletedAt !== undefined) {
            return yield* new NotFound({ resource: "monitor", id: monitorId })
          }
          yield* policy.require(opt.value.teamId, actorUserId, "read")
          return yield* channelRepo.listByMonitorId(monitorId)
        })

        return AlertService.of({ updateRecipients, listRecipients, evaluate, listHistory })
      }),
    )

  static readonly layer = AlertService.layerWithOptions({})
}