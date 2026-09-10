import { randomBytes, scryptSync } from "node:crypto"
import { Effect, Layer } from "effect"
import { PasswordHasher } from "../../application/PasswordHasher.ts"

export const NodePasswordHasher = {
  layer: Layer.effect(
    PasswordHasher,
    Effect.sync(() =>
      PasswordHasher.of({
        hash: (password: string) =>
          Effect.sync(() => {
            const salt = randomBytes(16).toString("hex")
            const derived = scryptSync(password, salt, 32) as Buffer
            return `${salt}:${derived.toString("hex")}`
          }),
        verify: (password: string, hash: string) =>
          Effect.sync(() => {
            const [salt, stored] = hash.split(":")
            if (!salt || !stored) return false
            const derived = scryptSync(password, salt, 32) as Buffer
            return derived.toString("hex") === stored
          }),
      }),
    ),
  ),
}
