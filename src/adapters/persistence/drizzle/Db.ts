import { Pool } from "pg"
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres"
import { Context, Effect, Layer } from "effect"
import { RepositoryError } from "../../../domain/errors.ts"
import * as schema from "./schema.ts"

export type FerritSchema = typeof schema

/**
 * Pool options for a connection string. `sslmode=disable` (the local Docker
 * database) connects without TLS. Anything else keeps the RDS behaviour:
 * pg >=8.23 lets the URL's sslmode override the explicit ssl option, which
 * breaks RDS's AWS-signed chain, so sslmode is stripped and TLS is required
 * without pinning the CA. The DATABASE_URL itself stays psql-compatible.
 */
export const poolConfig = (url: string): { readonly connectionString: string; readonly ssl: false | { readonly rejectUnauthorized: false } } => {
  const sslMode = /[?&]sslmode=([^&]*)/.exec(url)?.[1]
  const connectionString = url.replace(/([?&])sslmode=[^&]*&?/g, "$1").replace(/[?&]$/, "")
  return { connectionString, ssl: sslMode === "disable" ? false : { rejectUnauthorized: false } }
}

export class Db extends Context.Service<Db, NodePgDatabase<FerritSchema>>()("ferrit/Db") {
  static readonly layerConnectionString = (url: string): Layer.Layer<Db, RepositoryError> =>
    Layer.effect(
      Db,
      Effect.acquireRelease(
        Effect.try({
          try: () => {
            const pool = new Pool(poolConfig(url))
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
