import { and, asc, eq, inArray } from "drizzle-orm"
import { Effect, Layer, Redacted } from "effect"
import { SecretStore } from "../../../application/secrets/SecretStore.ts"
import { RepositoryError } from "../../../domain/errors.ts"
import { makeSecretCipher, secretContext } from "../../secrets/SecretCipher.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { fromIso, toIso } from "./rows.ts"
import { teamSecrets } from "./schema.ts"

/** Team secrets in Postgres, encrypted with the given key (base64, 32 bytes). Decrypted only in `resolve`. */
export const DrizzleSecretStore = {
  layer: (encryptionKey: Redacted.Redacted<string>) =>
    Layer.effect(
      SecretStore,
      Effect.gen(function*() {
        const db = yield* Db
        const cipher = yield* Effect.try({
          try: () => makeSecretCipher(encryptionKey),
          catch: (cause) => new RepositoryError({ cause, operation: "SecretStore.key" }),
        })
        return SecretStore.of({
          list: (teamId) =>
            attempt("SecretStore.list", () =>
              db.select({ name: teamSecrets.name, updatedAt: teamSecrets.updatedAt, updatedByUserId: teamSecrets.updatedByUserId })
                .from(teamSecrets).where(eq(teamSecrets.teamId, teamId)).orderBy(asc(teamSecrets.name))).pipe(
                Effect.map((rows) => rows.map((row) => ({ name: row.name, updatedAt: fromIso(row.updatedAt), updatedByUserId: row.updatedByUserId }))),
              ),
          set: (teamId, name, value, actorUserId, now) =>
            Effect.gen(function*() {
              const ciphertext = cipher.encrypt(Redacted.value(value), secretContext(teamId, name))
              const row = { teamId, name, ciphertext, updatedAt: toIso(now), updatedByUserId: actorUserId }
              yield* attempt("SecretStore.set", () =>
                db.insert(teamSecrets).values(row).onConflictDoUpdate({
                  target: [teamSecrets.teamId, teamSecrets.name],
                  set: { ciphertext, updatedAt: row.updatedAt, updatedByUserId: actorUserId },
                }))
            }),
          remove: (teamId, name) =>
            attempt("SecretStore.remove", () =>
              db.delete(teamSecrets).where(and(eq(teamSecrets.teamId, teamId), eq(teamSecrets.name, name))).returning({ name: teamSecrets.name })).pipe(
                Effect.map((rows) => rows.length > 0),
              ),
          resolve: (teamId, names) =>
            names.length === 0
              ? Effect.succeed(new Map())
              : attempt("SecretStore.resolve", () =>
                db.select({ name: teamSecrets.name, ciphertext: teamSecrets.ciphertext }).from(teamSecrets)
                  .where(and(eq(teamSecrets.teamId, teamId), inArray(teamSecrets.name, [...names])))).pipe(
                  Effect.flatMap((rows) =>
                    Effect.try({
                      try: () => new Map(rows.map((row) => [row.name, Redacted.make(cipher.decrypt(row.ciphertext, secretContext(teamId, row.name)))] as const)),
                      catch: (cause) => new RepositoryError({ cause, operation: "SecretStore.decrypt" }),
                    })
                  ),
                ),
        })
      }),
    ),
}
