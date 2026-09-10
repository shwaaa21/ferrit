import { describe, expect, it } from "vitest"
import { Effect, Layer } from "effect"
import { PasswordHasher } from "../../application/PasswordHasher.ts"
import { NodePasswordHasher } from "./NodePasswordHasher.ts"

describe("PasswordHasher (real adapter)", () => {
  it("hashes and verifies with real crypto (not fake hashed: prefix)", async () => {
    const TestLayer = Layer.mergeAll(
      NodePasswordHasher.layer,
    )

    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const hasher = yield* PasswordHasher
        const hash = yield* hasher.hash("Str0ng!Pass123")
        // Real hash must not be the fake prefix
        expect(hash).not.toBe("hashed:Str0ng!Pass123")
        expect(hash.length).toBeGreaterThan(20)
        expect(hash).toContain(":")

        const ok = yield* hasher.verify("Str0ng!Pass123", hash)
        expect(ok).toBe(true)

        const bad = yield* hasher.verify("WrongPass123", hash)
        expect(bad).toBe(false)

        return hash
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(result).toBeTruthy()
  })

  it("produces different hashes for same password due to salt", async () => {
    const TestLayer = NodePasswordHasher.layer

    const [h1, h2] = await Effect.runPromise(
      Effect.gen(function*() {
        const hasher = yield* PasswordHasher
        const a = yield* hasher.hash("SamePassword123")
        const b = yield* hasher.hash("SamePassword123")
        return [a, b] as const
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(h1).not.toBe(h2)
  })

  it("AuthService works end-to-end with real hasher (signup + signin)", async () => {
    const { AuthService } = await import("../../application/AuthService.ts")
    const { UserRepository } = await import("../../application/UserRepository.ts")
    const { TeamRepository } = await import("../../application/TeamRepository.ts")
    const { TeamMemberRepository } = await import("../../application/TeamMemberRepository.ts")
    const { Clock } = await import("../../application/Clock.ts")
    const { IdGenerator } = await import("../../application/IdGenerator.ts")

    const BaseLayer = Layer.mergeAll(
      UserRepository.layerInMemory,
      TeamRepository.layerInMemory,
      TeamMemberRepository.layerInMemory,
      NodePasswordHasher.layer,
      Clock.layerFixed("2026-01-01T00:00:00Z"),
      IdGenerator.layerDeterministic,
    )
    const TestLayer = AuthService.layer.pipe(Layer.provide(BaseLayer))

    const user = await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        yield* auth.signUp({ email: "real@example.com", password: "Str0ng!Pass123" })
        return yield* auth.signIn({ email: "real@example.com", password: "Str0ng!Pass123" })
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(user.email).toBe("real@example.com")

    let caught = false
    await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        return yield* auth.signIn({ email: "real@example.com", password: "WrongPass123" })
      }).pipe(
        Effect.provide(TestLayer),
        Effect.catchTag("NotAuthenticated", () =>
          Effect.sync(() => {
            caught = true
            return null as unknown as never
          }),
        ),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caught).toBe(true)
  })
})
