import { describe, expect, it } from "vitest"
import { Redacted } from "effect"
import { makeSecretCipher, secretContext } from "./SecretCipher.ts"

const key = Redacted.make(Buffer.alloc(32, 7).toString("base64"))
const otherKey = Redacted.make(Buffer.alloc(32, 9).toString("base64"))

describe("SecretCipher", () => {
  it("round-trips a value, with a different ciphertext each time", () => {
    const cipher = makeSecretCipher(key)
    const context = secretContext("t1", "SHOP_PASSWORD")
    const a = cipher.encrypt("hunter2", context)
    const b = cipher.encrypt("hunter2", context)
    expect(a).not.toBe(b)
    expect(a).not.toContain("hunter2")
    expect(a.startsWith("v1.")).toBe(true)
    expect(cipher.decrypt(a, context)).toBe("hunter2")
  })

  it("refuses a value moved to another secret or team, tampered with, or under another key", () => {
    const cipher = makeSecretCipher(key)
    const stored = cipher.encrypt("hunter2", secretContext("t1", "SHOP_PASSWORD"))
    expect(() => cipher.decrypt(stored, secretContext("t1", "OTHER"))).toThrow()
    expect(() => cipher.decrypt(stored, secretContext("t2", "SHOP_PASSWORD"))).toThrow()
    const parts = stored.split(".")
    const tampered = [...parts.slice(0, 3), Buffer.from("x").toString("base64url")].join(".")
    expect(() => cipher.decrypt(tampered, secretContext("t1", "SHOP_PASSWORD"))).toThrow()
    expect(() => makeSecretCipher(otherKey).decrypt(stored, secretContext("t1", "SHOP_PASSWORD"))).toThrow()
  })

  it("requires a 32-byte key", () => {
    expect(() => makeSecretCipher(Redacted.make("c2hvcnQ="))).toThrow("must be 32 bytes")
  })
})
