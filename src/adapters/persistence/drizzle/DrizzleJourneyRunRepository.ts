import { and, eq } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { JourneyRunRepository, toStored, type StoredJourneyRun } from "../../../application/journey/JourneyRunRepository.ts"
import { RepositoryError } from "../../../domain/errors.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { journeyRuns, journeyScreenshots } from "./schema.ts"

export const DrizzleJourneyRunRepositoryLayer = Layer.effect(
  JourneyRunRepository,
  Effect.gen(function*() {
    const db = yield* Db
    return JourneyRunRepository.of({
      save: (checkId, monitorId, result) =>
        attempt("JourneyRunRepository.save", () =>
          db.transaction(async (tx) => {
            const stored = toStored(checkId, monitorId, result)
            await tx.insert(journeyRuns).values({ checkId, monitorId, resultJson: JSON.stringify(stored.result) })
            if (result.screenshots.length > 0) {
              await tx.insert(journeyScreenshots).values(result.screenshots.map((shot, position) => ({
                checkId,
                position,
                name: shot.name,
                line: shot.line,
                pngBase64: Buffer.from(shot.png).toString("base64"),
              })))
            }
          })),
      findByCheckId: (checkId) =>
        attempt("JourneyRunRepository.findByCheckId", () => db.select().from(journeyRuns).where(eq(journeyRuns.checkId, checkId)).limit(1)).pipe(
          Effect.flatMap((rows) => {
            const row = rows[0]
            if (row === undefined) return Effect.succeed(Option.none<StoredJourneyRun>())
            return Effect.try({
              try: () => Option.some<StoredJourneyRun>({ checkId: row.checkId, monitorId: row.monitorId, result: JSON.parse(row.resultJson) }),
              catch: (cause) => new RepositoryError({ cause, operation: `JourneyRunRepository.parse ${checkId}` }),
            })
          }),
        ),
      screenshot: (checkId, index) =>
        attempt("JourneyRunRepository.screenshot", () =>
          db.select({ png: journeyScreenshots.pngBase64 }).from(journeyScreenshots)
            .where(and(eq(journeyScreenshots.checkId, checkId), eq(journeyScreenshots.position, index))).limit(1)).pipe(
            Effect.map((rows) => Option.map(Option.fromNullishOr(rows[0]), (row) => new Uint8Array(Buffer.from(row.png, "base64")))),
          ),
    })
  }),
)
