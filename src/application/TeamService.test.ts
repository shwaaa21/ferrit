import { describe, expect, it } from "vitest"
import { Effect, Layer } from "effect"
import { TeamService, TeamServiceLive } from "./TeamService.ts"
import { TeamRepository } from "./TeamRepository.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"
import { Clock } from "./Clock.ts"
import { IdGenerator } from "./IdGenerator.ts"

const makeTestLayer = () => {
  const BaseLayer = Layer.mergeAll(
    TeamRepository.layerInMemory,
    TeamMemberRepository.layerInMemory,
    Clock.layerFixed("2026-01-01T00:00:00Z"),
    IdGenerator.layerDeterministic,
  )
  return TeamServiceLive.pipe(Layer.provide(BaseLayer))
}

describe("TeamService", () => {
  it("creates a team with owner role and lists it for the owner", async () => {
    const TestLayer = makeTestLayer()
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const teamSvc = yield* TeamService
        const team = yield* teamSvc.createTeam({ name: "My Team", ownerId: "user-1" })
        const teams = yield* teamSvc.listForUser("user-1")
        return { team, teams }
      }).pipe(Effect.provide(TestLayer)),
    )

    expect(result.team.name).toBe("My Team")
    expect(result.team.ownerId).toBe("user-1")
    expect(result.teams.length).toBe(1)
    expect(result.teams[0]!.id).toBe(result.team.id)
  })

  it("returns ValidationError when team name is empty", async () => {
    const TestLayer = makeTestLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const svc = yield* TeamService
        return yield* svc.createTeam({ name: "", ownerId: "user-1" })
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

  it("personal team created by AuthService is listable via TeamService", async () => {
    const { UserRepository } = await import("./UserRepository.ts")
    const { PasswordHasher } = await import("./PasswordHasher.ts")
    const { AuthService } = await import("./AuthService.ts")

    const BaseLayer = Layer.mergeAll(
      UserRepository.layerInMemory,
      TeamRepository.layerInMemory,
      TeamMemberRepository.layerInMemory,
      PasswordHasher.layerFake,
      Clock.layerFixed("2026-01-01T00:00:00Z"),
      IdGenerator.layerDeterministic,
    )

    const SharedLayer = Layer.mergeAll(
      AuthService.layer,
      TeamServiceLive,
    ).pipe(Layer.provide(BaseLayer))

    const result = await Effect.runPromise(
      Effect.gen(function*() {
        const auth = yield* AuthService
        const teamSvc = yield* TeamService
        const signup = yield* auth.signUp({
          email: "gina@example.com",
          password: "Str0ng!Pass123",
        })
        const teams = yield* teamSvc.listForUser(signup.user.id)
        return { signup, teams }
      }).pipe(Effect.provide(SharedLayer)),
    )

    expect(result.teams.length).toBe(1)
    expect(result.teams[0]!.id).toBe(result.signup.team.id)
    expect(result.teams[0]!.name).toBe("gina@example.com's team")
  })
})
