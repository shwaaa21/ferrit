import { eq } from "drizzle-orm"
import { Effect, Layer, Option, Redacted } from "effect"
import { AiSettingsStore } from "../../../application/ai/AiSettingsStore.ts"
import { isProviderId, type ModelChoice } from "../../../domain/ai/ModelChoice.ts"
import { RepositoryError } from "../../../domain/errors.ts"
import { aiKeyContext, makeSecretCipher } from "../../secrets/SecretCipher.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { fromIso, toIso } from "./rows.ts"
import { teamAiSettings } from "./schema.ts"

type Row = typeof teamAiSettings.$inferSelect

const choiceOf = (row: Row): ModelChoice | undefined =>
  isProviderId(row.provider) ? { provider: row.provider, model: row.model, ...(row.baseUrl === null ? {} : { baseUrl: row.baseUrl }) } : undefined

/** AI settings in Postgres, the key encrypted with the secrets key (base64, 32 bytes). Decrypted only in `getWithKey`. */
export const DrizzleAiSettingsStore = {
  layer: (encryptionKey: Redacted.Redacted<string>) =>
    Layer.effect(
      AiSettingsStore,
      Effect.gen(function*() {
        const db = yield* Db
        const cipher = yield* Effect.try({
          try: () => makeSecretCipher(encryptionKey),
          catch: (cause) => new RepositoryError({ cause, operation: "AiSettingsStore.key" }),
        })
        const read = (teamId: string) =>
          attempt("AiSettingsStore.get", () => db.select().from(teamAiSettings).where(eq(teamAiSettings.teamId, teamId))).pipe(
            Effect.map((rows) => Option.fromUndefinedOr(rows[0])),
          )
        return AiSettingsStore.of({
          get: (teamId) =>
            read(teamId).pipe(Effect.map(Option.flatMap((row) => {
              const choice = choiceOf(row)
              return choice === undefined
                ? Option.none()
                : Option.some({ choice, keyLast4: row.keyLast4, updatedAt: fromIso(row.updatedAt), updatedByUserId: row.updatedByUserId })
            }))),
          getWithKey: (teamId) =>
            read(teamId).pipe(Effect.flatMap((found) => {
              if (Option.isNone(found)) return Effect.succeed(Option.none())
              const choice = choiceOf(found.value)
              if (choice === undefined) return Effect.succeed(Option.none())
              return Effect.try({
                try: () => Option.some({ choice, key: Redacted.make(cipher.decrypt(found.value.keyCiphertext, aiKeyContext(teamId))) }),
                catch: (cause) => new RepositoryError({ cause, operation: "AiSettingsStore.decrypt" }),
              })
            })),
          save: (teamId, choice, key, actorUserId, now) =>
            Effect.gen(function*() {
              const raw = Redacted.value(key)
              const row = {
                teamId,
                provider: choice.provider,
                model: choice.model,
                baseUrl: choice.baseUrl ?? null,
                keyCiphertext: cipher.encrypt(raw, aiKeyContext(teamId)),
                keyLast4: raw.slice(-4),
                updatedAt: toIso(now),
                updatedByUserId: actorUserId,
              }
              const { teamId: _, ...changes } = row
              yield* attempt("AiSettingsStore.save", () => db.insert(teamAiSettings).values(row).onConflictDoUpdate({ target: teamAiSettings.teamId, set: changes }))
            }),
          remove: (teamId) =>
            attempt("AiSettingsStore.remove", () => db.delete(teamAiSettings).where(eq(teamAiSettings.teamId, teamId)).returning({ teamId: teamAiSettings.teamId })).pipe(
              Effect.map((rows) => rows.length > 0),
            ),
        })
      }),
    ),
}
