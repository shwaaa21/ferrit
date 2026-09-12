import { DateTime, Effect, Layer, Option } from "effect"
import { Monitor } from "../../domain/Monitor.ts"
import type { IntervalMinutes } from "../../domain/Monitor.ts"
import { NotFound, RepositoryError } from "../../domain/errors.ts"
import { MonitorRepository } from "../../application/MonitorRepository.ts"
import { Sqlite } from "./Sqlite.ts"
import { fromBool, fromIso, toBool, toIso } from "./rows.ts"

interface MonitorRow {
  readonly id: string
  readonly team_id: string
  readonly created_by_user_id: string
  readonly name: string
  readonly url: string
  readonly interval_minutes: number
  readonly timeout_ms: number
  readonly expected_status: string | null
  readonly headers_json: string | null
  readonly paused: number
  readonly last_check_at: string | null
  readonly last_status: "up" | "down" | null
  readonly next_check_at: string
  readonly deleted_at: string | null
  readonly created_at: string
  readonly updated_at: string
}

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

const toMonitor = (row: MonitorRow): Monitor =>
  new Monitor({
    id: row.id,
    teamId: row.team_id,
    createdByUserId: row.created_by_user_id,
    name: row.name,
    url: row.url,
    intervalMinutes: row.interval_minutes as IntervalMinutes,
    timeoutMs: row.timeout_ms,
    ...(row.expected_status !== null ? { expectedStatus: row.expected_status } : {}),
    ...(row.headers_json !== null ? { headers: parseHeaders(row.headers_json, row.id) } : {}),
    paused: toBool(row.paused),
    ...(row.last_check_at !== null ? { lastCheckAt: fromIso(row.last_check_at) } : {}),
    ...(row.last_status !== null ? { lastStatus: row.last_status } : {}),
    nextCheckAt: fromIso(row.next_check_at),
    ...(row.deleted_at !== null ? { deletedAt: fromIso(row.deleted_at) } : {}),
    createdAt: fromIso(row.created_at),
    updatedAt: fromIso(row.updated_at),
  })

export const SqliteMonitorRepositoryLayer = Layer.effect(
  MonitorRepository,
  Effect.gen(function*() {
    const db = yield* Sqlite
    return MonitorRepository.of({
      create: (monitor) =>
        db.run(
          `INSERT INTO monitors (id, team_id, created_by_user_id, name, url, interval_minutes,
            timeout_ms, expected_status, headers_json, paused, last_check_at, last_status,
            next_check_at, deleted_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            monitor.id,
            monitor.teamId,
            monitor.createdByUserId,
            monitor.name,
            monitor.url,
            monitor.intervalMinutes,
            monitor.timeoutMs,
            monitor.expectedStatus ?? null,
            monitor.headers !== undefined ? JSON.stringify(monitor.headers) : null,
            fromBool(monitor.paused),
            monitor.lastCheckAt !== undefined ? toIso(monitor.lastCheckAt) : null,
            monitor.lastStatus ?? null,
            toIso(monitor.nextCheckAt),
            monitor.deletedAt !== undefined ? toIso(monitor.deletedAt) : null,
            toIso(monitor.createdAt),
            toIso(monitor.updatedAt),
          ],
        ).pipe(Effect.as(monitor)),
      findById: (id) =>
        db.get<MonitorRow>("SELECT * FROM monitors WHERE id = ?", [id]).pipe(
          Effect.map((row) => (row === null ? Option.none() : Option.some(toMonitor(row)))),
        ),
      listByTeamId: (teamId) =>
        db.all<MonitorRow>("SELECT * FROM monitors WHERE team_id = ? AND deleted_at IS NULL", [teamId]).pipe(
          Effect.map((rows) => rows.map(toMonitor)),
        ),
      countByTeamId: (teamId) =>
        db.get<{ count: number }>(
          "SELECT COUNT(*) AS count FROM monitors WHERE team_id = ? AND deleted_at IS NULL",
          [teamId],
        ).pipe(Effect.map((row) => row?.count ?? 0)),
      update: (monitor) =>
        db.run(
          `UPDATE monitors SET name = ?, url = ?, interval_minutes = ?, timeout_ms = ?,
            expected_status = ?, headers_json = ?, paused = ?, last_check_at = ?,
            last_status = ?, next_check_at = ?, deleted_at = ?, updated_at = ?
           WHERE id = ?`,
          [
            monitor.name,
            monitor.url,
            monitor.intervalMinutes,
            monitor.timeoutMs,
            monitor.expectedStatus ?? null,
            monitor.headers !== undefined ? JSON.stringify(monitor.headers) : null,
            fromBool(monitor.paused),
            monitor.lastCheckAt !== undefined ? toIso(monitor.lastCheckAt) : null,
            monitor.lastStatus ?? null,
            toIso(monitor.nextCheckAt),
            monitor.deletedAt !== undefined ? toIso(monitor.deletedAt) : null,
            toIso(monitor.updatedAt),
            monitor.id,
          ],
        ).pipe(Effect.as(monitor)),
      listDue: (now) =>
        db.all<MonitorRow>(
          "SELECT * FROM monitors WHERE deleted_at IS NULL AND paused = 0 AND next_check_at <= ?",
          [toIso(now)],
        ).pipe(Effect.map((rows) => rows.map(toMonitor))),
      softDelete: (id) =>
        Effect.gen(function*() {
          const row = yield* db.get<MonitorRow>("SELECT * FROM monitors WHERE id = ?", [id])
          if (row === null || row.deleted_at !== null) {
            return yield* new NotFound({ resource: "monitor", id })
          }
          const now = DateTime.nowUnsafe()
          yield* db.run("UPDATE monitors SET deleted_at = ?, updated_at = ? WHERE id = ?", [
            toIso(now),
            toIso(now),
            id,
          ])
        }),
    })
  }),
)
