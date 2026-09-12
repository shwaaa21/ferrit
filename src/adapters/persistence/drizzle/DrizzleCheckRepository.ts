import { desc, eq, lt } from "drizzle-orm"
import { Effect, Layer } from "effect"
import { CheckResult } from "../../../domain/CheckResult.ts"
import type { CheckErrorKind } from "../../../domain/CheckResult.ts"
import { CheckRepository } from "../../../application/CheckRepository.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { checkResults } from "./schema.ts"
import { fromIso, toIso } from "./rows.ts"

type CheckRow = typeof checkResults.$inferSelect

const toCheckResult = (row: CheckRow): CheckResult =>
  new CheckResult({
    id: row.id,
    monitorId: row.monitorId,
    checkedAt: fromIso(row.checkedAt),
    success: row.success,
    ...(row.statusCode !== null ? { statusCode: row.statusCode } : {}),
    latencyMs: row.latencyMs,
    ...(row.errorTag !== null ? { errorTag: row.errorTag as CheckErrorKind } : {}),
    ...(row.errorMessage !== null ? { errorMessage: row.errorMessage } : {}),
  })

const toRow = (result: CheckResult) => ({
  id: result.id,
  monitorId: result.monitorId,
  checkedAt: toIso(result.checkedAt),
  success: result.success,
  statusCode: result.statusCode ?? null,
  latencyMs: result.latencyMs,
  errorTag: result.errorTag ?? null,
  errorMessage: result.errorMessage ?? null,
})

export const DrizzleCheckRepositoryLayer = Layer.effect(
  CheckRepository,
  Effect.gen(function*() {
    const db = yield* Db
    return CheckRepository.of({
      insert: (result) =>
        attempt("CheckRepository.insert", () => db.insert(checkResults).values(toRow(result))).pipe(
          Effect.asVoid,
        ),
      listRecent: (monitorId, limit) =>
        attempt("CheckRepository.listRecent", () =>
          db.select().from(checkResults).where(eq(checkResults.monitorId, monitorId)).orderBy(
            desc(checkResults.checkedAt),
          ).limit(limit)).pipe(Effect.map((rows) => rows.map(toCheckResult))),
      purgeBefore: (cutoff) =>
        attempt("CheckRepository.purgeBefore", () =>
          db.delete(checkResults).where(lt(checkResults.checkedAt, toIso(cutoff))).returning({
            id: checkResults.id,
          })).pipe(Effect.map((rows) => rows.length)),
    })
  }),
)
