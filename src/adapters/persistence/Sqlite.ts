import { readFileSync } from "node:fs"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { Context, Effect, Layer } from "effect"
import { RepositoryError } from "../../domain/errors.ts"

const MIGRATION_001 = readFileSync(new URL("../../../migrations/001_init.sql", import.meta.url), "utf8")

export type SqliteParams = ReadonlyArray<SQLInputValue>

export interface SqliteApi {
  readonly all: <T>(sql: string, params?: SqliteParams) => Effect.Effect<ReadonlyArray<T>, RepositoryError>
  readonly get: <T>(sql: string, params?: SqliteParams) => Effect.Effect<T | null, RepositoryError>
  readonly run: (sql: string, params?: SqliteParams) => Effect.Effect<{ changes: number }, RepositoryError>
}

const wrap = (db: DatabaseSync): SqliteApi => ({
  all: <T>(sql: string, params: SqliteParams = []): Effect.Effect<ReadonlyArray<T>, RepositoryError> =>
    Effect.try({
      try: () => db.prepare(sql).all(...params) as unknown as ReadonlyArray<T>,
      catch: (cause) => new RepositoryError({ cause, operation: `Sqlite.all ${sql}` }),
    }),
  get: <T>(sql: string, params: SqliteParams = []): Effect.Effect<T | null, RepositoryError> =>
    Effect.try({
      try: () => (db.prepare(sql).get(...params) as unknown as T | undefined) ?? null,
      catch: (cause) => new RepositoryError({ cause, operation: `Sqlite.get ${sql}` }),
    }),
  run: (sql: string, params: SqliteParams = []): Effect.Effect<{ changes: number }, RepositoryError> =>
    Effect.try({
      try: () => {
        const result = db.prepare(sql).run(...params)
        return { changes: Number(result.changes) }
      },
      catch: (cause) => new RepositoryError({ cause, operation: `Sqlite.run ${sql}` }),
    }),
})

export class Sqlite extends Context.Service<Sqlite, SqliteApi>()("ferrit/Sqlite") {
  static readonly layerMemory = (): Layer.Layer<Sqlite, RepositoryError> =>
    Layer.effect(
      Sqlite,
      Effect.acquireRelease(
        Effect.try({
          try: () => {
            const db = new DatabaseSync(":memory:")
            db.exec("PRAGMA foreign_keys = ON")
            db.exec(MIGRATION_001)
            return db
          },
          catch: (cause) => new RepositoryError({ cause, operation: "Sqlite.open" }),
        }),
        (db) => Effect.sync(() => db.close()),
      ).pipe(Effect.map((db) => Sqlite.of(wrap(db)))),
    )
}
