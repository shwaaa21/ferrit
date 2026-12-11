import { and, desc, eq } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { AlertChannelRepository } from "../../../application/AlertChannelRepository.ts"
import { AlertNotificationRepository } from "../../../application/AlertNotificationRepository.ts"
import { AlertChannel } from "../../../domain/AlertChannel.ts"
import { AlertNotification, type AlertKind, type AlertStatus } from "../../../domain/AlertNotification.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { fromIso, toIso } from "./rows.ts"
import { alertChannels, alertNotifications } from "./schema.ts"

// Alert recipients and the record of every alert sent (M4), in Postgres.

export const DrizzleAlertChannelRepositoryLayer = Layer.effect(
  AlertChannelRepository,
  Effect.gen(function*() {
    const db = yield* Db
    const toChannel = (row: typeof alertChannels.$inferSelect) =>
      new AlertChannel({ id: row.id, monitorId: row.monitorId, email: row.email, createdAt: fromIso(row.createdAt) })
    return AlertChannelRepository.of({
      listByMonitorId: (monitorId) =>
        attempt("AlertChannelRepository.list", () => db.select().from(alertChannels).where(eq(alertChannels.monitorId, monitorId)).orderBy(alertChannels.email)).pipe(
          Effect.map((rows) => rows.map(toChannel)),
        ),
      replaceAll: (monitorId, channels) =>
        attempt("AlertChannelRepository.replaceAll", () =>
          db.transaction(async (tx) => {
            await tx.delete(alertChannels).where(eq(alertChannels.monitorId, monitorId))
            if (channels.length > 0) {
              await tx.insert(alertChannels).values(channels.map((c) => ({ id: c.id, monitorId, email: c.email, createdAt: toIso(c.createdAt) })))
            }
          })).pipe(Effect.as(channels)),
    })
  }),
)

export const DrizzleAlertNotificationRepositoryLayer = Layer.effect(
  AlertNotificationRepository,
  Effect.gen(function*() {
    const db = yield* Db
    const toNotification = (row: typeof alertNotifications.$inferSelect) =>
      new AlertNotification({
        id: row.id,
        monitorId: row.monitorId,
        kind: row.kind as AlertKind,
        recipient: row.recipientEmail,
        status: row.status as AlertStatus,
        sentAt: fromIso(row.sentAt),
        ...(row.error === null ? {} : { error: row.error }),
      })
    return AlertNotificationRepository.of({
      create: (n) =>
        attempt("AlertNotificationRepository.create", () =>
          db.insert(alertNotifications).values({
            id: n.id,
            monitorId: n.monitorId,
            recipientEmail: n.recipient,
            kind: n.kind,
            status: n.status,
            sentAt: toIso(n.sentAt),
            error: n.error ?? null,
          })).pipe(Effect.asVoid),
      listByMonitorId: (monitorId, limit) =>
        attempt("AlertNotificationRepository.list", () =>
          db.select().from(alertNotifications).where(eq(alertNotifications.monitorId, monitorId)).orderBy(desc(alertNotifications.sentAt)).limit(limit)).pipe(
            Effect.map((rows) => rows.map(toNotification)),
          ),
      findLastDownSent: (monitorId) =>
        attempt("AlertNotificationRepository.lastDown", () =>
          db.select().from(alertNotifications)
            .where(and(eq(alertNotifications.monitorId, monitorId), eq(alertNotifications.kind, "down"), eq(alertNotifications.status, "sent")))
            .orderBy(desc(alertNotifications.sentAt)).limit(1)).pipe(
            Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), toNotification)),
          ),
    })
  }),
)
