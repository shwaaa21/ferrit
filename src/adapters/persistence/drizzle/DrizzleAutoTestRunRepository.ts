import { and, eq } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { AutoTestRunRepository, toStored, type StoredAutoTestRun } from "../../../application/autotest/AutoTestRunRepository.ts"
import { RepositoryError } from "../../../domain/errors.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { autoTestRuns, autoTestScreenshots } from "./schema.ts"

export const DrizzleAutoTestRunRepositoryLayer = Layer.effect(
  AutoTestRunRepository,
  Effect.gen(function*() {
    const db = yield* Db
    return AutoTestRunRepository.of({
      save: (checkId, monitorId, result) =>
        attempt("AutoTestRunRepository.save", () =>
          db.transaction(async (tx) => {
            const stored = toStored(checkId, monitorId, result)
            await tx.insert(autoTestRuns).values({ checkId, monitorId, resultJson: JSON.stringify(stored.result) })
            if (result.screenshots.length > 0) {
              await tx.insert(autoTestScreenshots).values(result.screenshots.map((shot, position) => ({
                checkId,
                position,
                name: shot.name,
                line: shot.line,
                pngBase64: Buffer.from(shot.png).toString("base64"),
              })))
            }
          })),
      findByCheckId: (checkId) =>
        attempt("AutoTestRunRepository.findByCheckId", () => db.select().from(autoTestRuns).where(eq(autoTestRuns.checkId, checkId)).limit(1)).pipe(
          Effect.flatMap((rows) => {
            const row = rows[0]
            if (row === undefined) return Effect.succeed(Option.none<StoredAutoTestRun>())
            return Effect.try({
              try: () => Option.some<StoredAutoTestRun>({ checkId: row.checkId, monitorId: row.monitorId, result: JSON.parse(row.resultJson) }),
              catch: (cause) => new RepositoryError({ cause, operation: `AutoTestRunRepository.parse ${checkId}` }),
            })
          }),
        ),
      screenshot: (checkId, index) =>
        attempt("AutoTestRunRepository.screenshot", () =>
          db.select({ png: autoTestScreenshots.pngBase64 }).from(autoTestScreenshots)
            .where(and(eq(autoTestScreenshots.checkId, checkId), eq(autoTestScreenshots.position, index))).limit(1)).pipe(
            Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), (row) => new Uint8Array(Buffer.from(row.png, "base64")))),
          ),
    })
  }),
)
