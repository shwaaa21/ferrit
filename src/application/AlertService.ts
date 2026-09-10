import { Context, DateTime, Effect, Layer, Schedule } from "effect"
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

export class AlertService extends Context.Service<AlertService, {
  readonly updateRecipients: (
    input: UpdateRecipientsInput,
    actorUserId: string,
  ) => Effect.Effect<ReadonlyArray<AlertChannel>, ValidationError | NotFound | NotAuthorized | RepositoryError>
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
            const outcome = yield* attempt({ ...buildAlertEmail(monitor, kind, result.checkedAt, reason), to: [channel.email] })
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

        return AlertService.of({ updateRecipients, evaluate, listHistory })
      }),
    )

  static readonly layer = AlertService.layerWithOptions({})
}