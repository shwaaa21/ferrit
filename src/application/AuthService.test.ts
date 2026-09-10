import { describe, expect, it } from "vitest"
import { Effect, Exit, Layer } from "effect"
import { AuthService } from "./AuthService.ts"
import { UserRepository } from "./UserRepository.ts"
import { TeamRepository } from "./TeamRepository.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"
import { PasswordHasher } from "./PasswordHasher.ts"
import { Clock } from "./Clock.ts"
import { IdGenerator } from "./IdGenerator.ts"

const makeTestLayer = () => {
  const BaseLayer = Layer.mergeAll(
    UserRepository.layerInMemory,
    TeamRepository.layerInMemory,
    TeamMemberRepository.layerInMemory,
    PasswordHasher.layerFake,
    Clock.layerFixed("2026-01-01T00:00:00Z"),
    IdGenerator.layerDeterministic,
  )
  return AuthService.layer.pipe(Layer.provide(BaseLayer))
}

describe("AuthService.signUp", () => {
  it("creates a user with valid email and password and auto-creates a personal team", async () => {
    const TestLayer = makeTestLayer()
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        return yield* auth.signUp({
          email: "alice@example.com",
          password: "Str0ng!Pass123",
        })
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(result.user.email).toBe("alice@example.com")
    expect(result.user.id).toBeTruthy()
    expect(result.team.name).toBe("alice@example.com's team")
    expect(result.team.ownerId).toBe(result.user.id)
    expect(result.membership.role).toBe("owner")
    expect(result.membership.teamId).toBe(result.team.id)
    expect(result.membership.userId).toBe(result.user.id)
  })

  it("returns ValidationError when email is invalid", async () => {
    const TestLayer = makeTestLayer()
    const exit = await Effect.runPromiseExit(
      Effect.gen(function*() {
        const auth = yield* AuthService
        return yield* auth.signUp({
          email: "not-an-email",
          password: "Str0ng!Pass123",
        })
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      const causeStr = String(exit.cause)
      expect(causeStr).toContain("ValidationError")
    }
    // More direct: use Effect.catchTag
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        return yield* auth.signUp({ email: "not-an-email", password: "Str0ng!Pass123" })
      }).pipe(
        Effect.provide(TestLayer),
        Effect.catchTag("ValidationError", (e) =>
          Effect.sync(() => {
            caughtTag = e._tag
            return null as unknown as never
          }),
        ),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("ValidationError")
  })

  it("returns ValidationError when password is too weak", async () => {
    const TestLayer = makeTestLayer()
    let caughtTag: string | null = null
    let caughtField: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        return yield* auth.signUp({ email: "bob@example.com", password: "short" })
      }).pipe(
        Effect.provide(TestLayer),
        Effect.catchTag("ValidationError", (e) => {
          caughtTag = e._tag
          caughtField = (e as unknown as { field: string }).field
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("ValidationError")
    expect(caughtField).toBe("password")
  })

  it("returns Conflict when email already registered", async () => {
    const TestLayer = makeTestLayer()
    const program = Effect.gen(function*() {
      const auth = yield* AuthService
      yield* auth.signUp({ email: "carol@example.com", password: "Str0ng!Pass123" })
      return yield* auth.signUp({ email: "carol@example.com", password: "Str0ng!Pass123" })
    }).pipe(Effect.provide(TestLayer))

    let caughtTag: string | null = null
    await Effect.runPromise(
      program.pipe(
        Effect.catchTag("Conflict", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("Conflict")
  })

  it("is case-insensitive for duplicate email check", async () => {
    const TestLayer = makeTestLayer()
    const program = Effect.gen(function*() {
      const auth = yield* AuthService
      yield* auth.signUp({ email: "dave@example.com", password: "Str0ng!Pass123" })
      return yield* auth.signUp({ email: "DAVE@example.com", password: "Str0ng!Pass123" })
    }).pipe(Effect.provide(TestLayer))

    let caughtTag: string | null = null
    await Effect.runPromise(
      program.pipe(
        Effect.catchTag("Conflict", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("Conflict")
  })
})

describe("AuthService.signIn", () => {
  it("succeeds with correct password", async () => {
    const TestLayer = makeTestLayer()
    const user = await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        yield* auth.signUp({ email: "eve@example.com", password: "Str0ng!Pass123" })
        return yield* auth.signIn({ email: "eve@example.com", password: "Str0ng!Pass123" })
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(user.email).toBe("eve@example.com")
  })

  it("returns NotAuthenticated when password is wrong", async () => {
    const TestLayer = makeTestLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        yield* auth.signUp({ email: "frank@example.com", password: "Str0ng!Pass123" })
        return yield* auth.signIn({ email: "frank@example.com", password: "WrongPass123" })
      }).pipe(
        Effect.provide(TestLayer),
        Effect.catchTag("NotAuthenticated", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("NotAuthenticated")
  })

  it("returns NotAuthenticated when user does not exist", async () => {
    const TestLayer = makeTestLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        return yield* auth.signIn({ email: "ghost@example.com", password: "Str0ng!Pass123" })
      }).pipe(
        Effect.provide(TestLayer),
        Effect.catchTag("NotAuthenticated", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("NotAuthenticated")
  })

  it("returns ValidationError when signIn email is invalid", async () => {
    const TestLayer = makeTestLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        return yield* auth.signIn({ email: "bad-email", password: "Str0ng!Pass123" })
      }).pipe(
        Effect.provide(TestLayer),
        Effect.catchTag("ValidationError", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("ValidationError")
  })
})
