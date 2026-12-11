import { desc, eq, max } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { ScriptVersionRepository, TriageRepository } from "../../../application/autotest/ScriptHistoryRepository.ts"
import type { AutoTestTriage, ScriptAuthor, ScriptVersion } from "../../../domain/autotest/ScriptHistory.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { fromIso, toIso } from "./rows.ts"
import { autoTestScriptVersions, autoTestTriages } from "./schema.ts"

// Script versions and AI triages (docs/auto-tests.md §6.4a), in Postgres.

const toVersion = (row: typeof autoTestScriptVersions.$inferSelect): ScriptVersion => ({
  monitorId: row.monitorId,
  version: row.version,
  script: row.script,
  createdAt: fromIso(row.createdAt),
  author: row.authorKind === "ai"
    ? { kind: "ai", ...(row.authorUserId === null ? {} : { approvedByUserId: row.authorUserId }) }
    : { kind: "user", userId: row.authorUserId ?? "" },
  ...(row.note === null ? {} : { note: row.note }),
})

const authorUser = (author: ScriptAuthor): string | null => author.kind === "user" ? author.userId : author.approvedByUserId ?? null

export const DrizzleScriptVersionRepositoryLayer = Layer.effect(
  ScriptVersionRepository,
  Effect.gen(function*() {
    const db = yield* Db
    return ScriptVersionRepository.of({
      append: (monitorId, script, author, now, note) =>
        attempt("ScriptVersionRepository.append", () =>
          db.transaction(async (tx) => {
            const [latest] = await tx.select({ version: max(autoTestScriptVersions.version) }).from(autoTestScriptVersions).where(eq(autoTestScriptVersions.monitorId, monitorId))
            const row = {
              monitorId,
              version: (latest?.version ?? 0) + 1,
              script,
              createdAt: toIso(now),
              authorKind: author.kind,
              authorUserId: authorUser(author),
              note: note ?? null,
            }
            await tx.insert(autoTestScriptVersions).values(row)
            return toVersion(row)
          })),
      list: (monitorId, limit) =>
        attempt("ScriptVersionRepository.list", () =>
          db.select().from(autoTestScriptVersions).where(eq(autoTestScriptVersions.monitorId, monitorId)).orderBy(desc(autoTestScriptVersions.version)).limit(limit)).pipe(
            Effect.map((rows) => rows.map(toVersion)),
          ),
    })
  }),
)

type TriageBody = Omit<AutoTestTriage, "id" | "monitorId" | "checkId" | "createdAt">

const toTriage = (row: typeof autoTestTriages.$inferSelect): AutoTestTriage => ({
  ...(JSON.parse(row.resultJson) as TriageBody),
  id: row.id,
  monitorId: row.monitorId,
  checkId: row.checkId,
  createdAt: fromIso(row.createdAt),
})

export const DrizzleTriageRepositoryLayer = Layer.effect(
  TriageRepository,
  Effect.gen(function*() {
    const db = yield* Db
    return TriageRepository.of({
      save: ({ id, monitorId, checkId, createdAt, ...body }) =>
        attempt("TriageRepository.save", () =>
          db.insert(autoTestTriages).values({ id, monitorId, checkId, createdAt: toIso(createdAt), resultJson: JSON.stringify(body) })
            .onConflictDoUpdate({ target: autoTestTriages.id, set: { resultJson: JSON.stringify(body) } })).pipe(Effect.asVoid),
      findById: (id) =>
        attempt("TriageRepository.findById", () => db.select().from(autoTestTriages).where(eq(autoTestTriages.id, id))).pipe(
          Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), toTriage)),
        ),
      latest: (monitorId) =>
        attempt("TriageRepository.latest", () =>
          db.select().from(autoTestTriages).where(eq(autoTestTriages.monitorId, monitorId)).orderBy(desc(autoTestTriages.createdAt)).limit(1)).pipe(
            Effect.map((rows) => Option.map(Option.fromUndefinedOr(rows[0]), toTriage)),
          ),
    })
  }),
)
