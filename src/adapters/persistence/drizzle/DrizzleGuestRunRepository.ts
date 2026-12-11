import { and, eq, gt, isNull, lte } from "drizzle-orm"
import { Effect, Layer, Option, Schema } from "effect"
import { GuestRun, GuestRunResult } from "../../../domain/demo/GuestRun.ts"
import { RepositoryError } from "../../../domain/errors.ts"
import { GuestRunRepository } from "../../../application/demo/GuestRunRepository.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { guestRuns } from "./schema.ts"
import { fromIso, toIso } from "./rows.ts"

type GuestRunRow = typeof guestRuns.$inferSelect

const parseRow = (row: GuestRunRow): GuestRun => {
  let result
  try {
    result = Schema.decodeUnknownSync(GuestRunResult)(JSON.parse(row.resultJson))
  } catch (cause) {
    throw new RepositoryError({ cause, operation: `GuestRunRepository.parseResult ${row.id}` })
  }
  return new GuestRun({
    id: row.id,
    visitorId: row.visitorId,
    claimToken: row.claimToken,
    name: row.name,
    script: row.script,
    result,
    createdAt: fromIso(row.createdAt),
    expiresAt: fromIso(row.expiresAt),
    ...(row.claimedAt !== null ? { claimedAt: fromIso(row.claimedAt) } : {}),
    ...(row.claimedByUserId !== null ? { claimedByUserId: row.claimedByUserId } : {}),
    ...(row.monitorId !== null ? { monitorId: row.monitorId } : {}),
  })
}

// The result is validated on the way out, so a hand-edited row can't smuggle
// anything into the UI.

const toRow = (run: GuestRun) => ({
  id: run.id,
  visitorId: run.visitorId,
  claimToken: run.claimToken,
  name: run.name,
  script: run.script,
  resultJson: JSON.stringify(Schema.encodeSync(GuestRunResult)(run.result)),
  createdAt: toIso(run.createdAt),
  expiresAt: toIso(run.expiresAt),
  claimedAt: run.claimedAt !== undefined ? toIso(run.claimedAt) : null,
  claimedByUserId: run.claimedByUserId ?? null,
  monitorId: run.monitorId ?? null,
})

export const DrizzleGuestRunRepositoryLayer = Layer.effect(
  GuestRunRepository,
  Effect.gen(function*() {
    const db = yield* Db

    const byToken = (claimToken: string) =>
      attempt("GuestRunRepository.findByClaimToken", () =>
        db.select().from(guestRuns).where(eq(guestRuns.claimToken, claimToken)).limit(1)).pipe(
        Effect.map((rows) => Option.fromNullishOr(rows[0]).pipe(Option.map(parseRow))),
      )

    return GuestRunRepository.of({
      create: (run) =>
        attempt("GuestRunRepository.create", () => db.insert(guestRuns).values(toRow(run))).pipe(Effect.as(run)),
      findByClaimToken: byToken,
      claim: (input) =>
        attempt("GuestRunRepository.claim", () =>
          db.update(guestRuns).set({
            claimedAt: toIso(input.now),
            claimedByUserId: input.userId,
          }).where(and(
            eq(guestRuns.claimToken, input.claimToken),
            eq(guestRuns.visitorId, input.visitorId),
            isNull(guestRuns.claimedAt),
            gt(guestRuns.expiresAt, toIso(input.now)),
          )).returning()).pipe(Effect.map((rows) => Option.fromNullishOr(rows[0]).pipe(Option.map(parseRow)))),
      attachMonitor: (id, monitorId) =>
        attempt("GuestRunRepository.attachMonitor", () =>
          db.update(guestRuns).set({ monitorId }).where(eq(guestRuns.id, id))).pipe(Effect.asVoid),
      release: (id) =>
        attempt("GuestRunRepository.release", () =>
          db.update(guestRuns).set({ claimedAt: null, claimedByUserId: null, monitorId: null })
            .where(and(eq(guestRuns.id, id), isNull(guestRuns.monitorId)))).pipe(Effect.asVoid),
      deleteExpired: (now) =>
        attempt("GuestRunRepository.deleteExpired", () =>
          db.delete(guestRuns).where(lte(guestRuns.expiresAt, toIso(now))).returning({ id: guestRuns.id })).pipe(
          Effect.map((rows) => rows.length),
        ),
    })
  }),
)
