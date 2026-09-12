import { Pool } from "pg"
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { Context, Effect, Layer } from "effect"
import { RepositoryError } from "../../../domain/errors.ts"
import * as schema from "./schema.ts"

export type FerritSchema = typeof schema

export class Db extends Context.Service<Db, NodePgDatabase<FerritSchema>>()("ferrit/Db") {
  static readonly layerConnectionString = (url: string): Layer.Layer<Db, RepositoryError> =>
    Layer.effect(
      Db,
      Effect.acquireRelease(
        Effect.try({
          try: () => {
            // pg >=8.23 lets the URL's sslmode override the explicit ssl
            // option, breaking RDS (self-signed chain). Strip sslmode and
            // set require-without-verify explicitly; the untouched
            // DATABASE_URL stays psql/libpq-compatible (sslmode=require).
            const withoutSslMode = url.replace(/([?&])sslmode=[^&]*/g, "$1").replace(/[?&]$/, "")
            // RDS uses the AWS CA bundle; encrypt without pinning the CA.
            const pool = new Pool({
              connectionString: withoutSslMode,
              ssl: { rejectUnauthorized: false },
            })
            return { pool, db: drizzle(pool, { schema }) }
          },
          catch: (cause) => new RepositoryError({ cause, operation: "Db.open" }),
        }),
        ({ pool }) =>
          Effect.tryPromise({
            try: () => pool.end(),
            catch: (cause) => new RepositoryError({ cause, operation: "Db.close" }),
          }).pipe(Effect.catch(() => Effect.void)),
      ).pipe(Effect.map(({ db }) => Db.of(db))),
    )
}
