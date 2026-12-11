import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import { Redacted } from "effect"

// AES-256-GCM for team secrets. Each value gets a fresh 12-byte IV, and the
// ciphertext is bound to its team and name (additional authenticated data), so
// a stored value can't be copied onto another secret or team. Stored as
// `v1.<iv>.<tag>.<ciphertext>` in base64url. In production the key comes from a
// KMS-managed data key (M6); locally from SECRETS_ENCRYPTION_KEY.

export interface SecretCipher {
  readonly encrypt: (plaintext: string, context: string) => string
  /** Throws if the value was tampered with, or encrypted under another key or context. */
  readonly decrypt: (stored: string, context: string) => string
}

/** A cipher from a base64-encoded 32-byte key, e.g. `openssl rand -base64 32`. */
export const makeSecretCipher = (base64Key: Redacted.Redacted<string>): SecretCipher => {
  const key = Buffer.from(Redacted.value(base64Key), "base64")
  if (key.length !== 32) throw new Error("SECRETS_ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32).")
  return {
    encrypt: (plaintext, context) => {
      const iv = randomBytes(12)
      const cipher = createCipheriv("aes-256-gcm", key, iv)
      cipher.setAAD(Buffer.from(context, "utf8"))
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
      return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".")
    },
    decrypt: (stored, context) => {
      const [version, iv, tag, ciphertext] = stored.split(".")
      if (version !== "v1" || iv === undefined || tag === undefined || ciphertext === undefined) throw new Error("Unknown secret format.")
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"))
      decipher.setAAD(Buffer.from(context, "utf8"))
      decipher.setAuthTag(Buffer.from(tag, "base64url"))
      return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8")
    },
  }
}

/** The additional authenticated data for a team's secret. */
export const secretContext = (teamId: string, name: string): string => `ferrit-secret:${teamId}:${name}`

/** The additional authenticated data for a team's AI provider key. */
export const aiKeyContext = (teamId: string): string => `ferrit-ai-key:${teamId}`
