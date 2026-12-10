import { and, eq, isNull, lte, sql } from "drizzle-orm"
import { DateTime, Effect, Layer, Option } from "effect"
import { Monitor, monitorKind } from "../../../domain/Monitor.ts"
import type { AutoTestSettings } from "../../../domain/autotest/AutoTestSettings.ts"
import type { IntervalMinutes } from "../../../domain/Monitor.ts"
import { NotFound, RepositoryError } from "../../../domain/errors.ts"
import { MonitorRepository } from "../../../application/MonitorRepository.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { monitors } from "./schema.ts"
import { fromIso, toIso } from "./rows.ts"

type MonitorRow = typeof monitors.$inferSelect

const parseHeaders = (json: string | null, monitorId: string): Record<string, string> | undefined => {
  if (json === null) {
    return undefined
  }
  try {
    return JSON.parse(json) as Record<string, string>
  } catch (cause) {
    throw new RepositoryError({ cause, operation: `MonitorRepository.parseHeaders ${monitorId}` })
  }
}

const parseSettings = (json: string, monitorId: string): AutoTestSettings => {
  try {
    return JSON.parse(json) as AutoTestSettings
  } catch (cause) {
    throw new RepositoryError({ cause, operation: `MonitorRepository.parseSettings ${monitorId}` })
  }
}

const toMonitor = (row: MonitorRow): Monitor =>
  new Monitor({
    id: row.id,
    teamId: row.teamId,
    createdByUserId: row.createdByUserId,
    kind: row.kind === "auto_test" ? "auto_test" : "http",
    name: row.name,
    url: row.url,
    ...(row.script !== null ? { script: row.script } : {}),
    ...(row.autoTestSettingsJson !== null ? { autoTestSettings: parseSettings(row.autoTestSettingsJson, row.id) } : {}),
    intervalMinutes: row.intervalMinutes as IntervalMinutes,
    timeoutMs: row.timeoutMs,
    ...(row.expectedStatus !== null ? { expectedStatus: row.expectedStatus } : {}),
    ...(row.headersJson !== null ? { headers: parseHeaders(row.headersJson, row.id) } : {}),
    paused: row.paused ?? false,
    ...(row.lastCheckAt !== null ? { lastCheckAt: fromIso(row.lastCheckAt) } : {}),
    ...(row.lastStatus !== null ? { lastStatus: row.lastStatus as "up" | "down" } : {}),
    nextCheckAt: fromIso(row.nextCheckAt),
    ...(row.deletedAt !== null ? { deletedAt: fromIso(row.deletedAt) } : {}),
    createdAt: fromIso(row.createdAt),
    updatedAt: fromIso(row.updatedAt),
  })

const toRow = (monitor: Monitor) => ({
  id: monitor.id,
  teamId: monitor.teamId,
  createdByUserId: monitor.createdByUserId,
  kind: monitorKind(monitor),
  name: monitor.name,
  url: monitor.url,
  script: monitor.script ?? null,
  autoTestSettingsJson: monitor.autoTestSettings !== undefined ? JSON.stringify(monitor.autoTestSettings) : null,
  intervalMinutes: monitor.intervalMinutes,
  timeoutMs: monitor.timeoutMs,
  expectedStatus: monitor.expectedStatus ?? null,
  headersJson: monitor.headers !== undefined ? JSON.stringify(monitor.headers) : null,
  paused: monitor.paused,
  lastCheckAt: monitor.lastCheckAt !== undefined ? toIso(monitor.lastCheckAt) : null,
  lastStatus: monitor.lastStatus ?? null,
  nextCheckAt: toIso(monitor.nextCheckAt),
  deletedAt: monitor.deletedAt !== undefined ? toIso(monitor.deletedAt) : null,
  createdAt: toIso(monitor.createdAt),
  updatedAt: toIso(monitor.updatedAt),
})

export const DrizzleMonitorRepositoryLayer = Layer.effect(
  MonitorRepository,
  Effect.gen(function*() {
    const db = yield* Db
    return MonitorRepository.of({
      create: (monitor) =>
        attempt("MonitorRepository.create", () => db.insert(monitors).values(toRow(monitor))).pipe(
          Effect.as(monitor),
        ),
      findById: (id) =>
        attempt("MonitorRepository.findById", () => db.select().from(monitors).where(eq(monitors.id, id))).pipe(
          Effect.map((rows) => (rows.length === 0 ? Option.none() : Option.some(toMonitor(rows[0] as MonitorRow)))),
        ),
      listByTeamId: (teamId) =>
        attempt(
          "MonitorRepository.listByTeamId",
          () =>
            db.select().from(monitors).where(and(eq(monitors.teamId, teamId), isNull(monitors.deletedAt))),
        ).pipe(Effect.map((rows) => rows.map(toMonitor))),
      countByTeamId: (teamId) =>
        attempt(
          "MonitorRepository.countByTeamId",
          () =>
            db.select({ count: sql<number>`count(*)` }).from(monitors).where(
              and(eq(monitors.teamId, teamId), isNull(monitors.deletedAt)),
            ),
        ).pipe(Effect.map((rows) => Number(rows[0]?.count ?? 0))),
      update: (monitor) =>
        attempt("MonitorRepository.update", () =>
          db.update(monitors).set({ ...toRow(monitor), id: undefined }).where(eq(monitors.id, monitor.id))).pipe(
            Effect.as(monitor),
          ),
      listDue: (now) =>
        attempt(
          "MonitorRepository.listDue",
          () =>
            db.select().from(monitors).where(
              and(isNull(monitors.deletedAt), eq(monitors.paused, false), lte(monitors.nextCheckAt, toIso(now))),
            ),
        ).pipe(Effect.map((rows) => rows.map(toMonitor))),
      softDelete: (id) =>
        Effect.gen(function*() {
          const rows = yield* attempt(
            "MonitorRepository.softDelete.read",
            () => db.select().from(monitors).where(eq(monitors.id, id)),
          )
          const row = rows[0] as MonitorRow | undefined
          if (row === undefined || row.deletedAt !== null) {
            return yield* new NotFound({ resource: "monitor", id })
          }
          const now = DateTime.nowUnsafe()
          yield* attempt(
            "MonitorRepository.softDelete.write",
            () =>
              db.update(monitors).set({ deletedAt: toIso(now), updatedAt: toIso(now) }).where(
                eq(monitors.id, id),
              ),
          )
        }),
    })
  }),
)
