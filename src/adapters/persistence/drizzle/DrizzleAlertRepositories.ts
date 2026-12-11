import { and, desc, eq } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { AlertNotificationRepository } from "../../../application/AlertNotificationRepository.ts"
import { AlertNotification, type AlertKind, type AlertStatus } from "../../../domain/AlertNotification.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { fromIso, toIso } from "./rows.ts"
import { alertNotifications } from "./schema.ts"

// The record of every alert sent (M4), in Postgres. Recipients come from delivery groups.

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
