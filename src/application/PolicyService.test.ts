import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer } from "effect"
import { TeamMember } from "../domain/TeamMember.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"
import { PolicyService } from "./PolicyService.ts"

const TestLayer = (() => {
  const Repo = TeamMemberRepository.layerInMemory
  const Policy = PolicyService.layer.pipe(Layer.provide(Repo))
  return Layer.mergeAll(Repo, Policy)
})()

const seedMembers = Effect.gen(function*() {
  const repo = yield* TeamMemberRepository
  const now = DateTime.makeUnsafe(new Date("2026-01-01T00:00:00Z"))
  const mk = (userId: string, role: "owner" | "admin" | "member" | "viewer") =>
    repo.create(new TeamMember({ teamId: "team-1", userId, role, createdAt: now }))
  yield* mk("u-owner", "owner")
  yield* mk("u-admin", "admin")
  yield* mk("u-member", "member")
  yield* mk("u-viewer", "viewer")
})

describe("PolicyService", () => {
  it("viewer can read but cannot write", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembers
        const policy = yield* PolicyService
        const canRead = yield* policy.can("team-1", "u-viewer", "read")
        const canWrite = yield* policy.can("team-1", "u-viewer", "write")
        return { canRead, canWrite }
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result.canRead).toBe(true)
    expect(result.canWrite).toBe(false)
  })

  it("member can write but cannot admin", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembers
        const policy = yield* PolicyService
        const canWrite = yield* policy.can("team-1", "u-member", "write")
        const canAdmin = yield* policy.can("team-1", "u-member", "admin")
        return { canWrite, canAdmin }
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result.canWrite).toBe(true)
    expect(result.canAdmin).toBe(false)
  })

  it("owner can do everything including owner action", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembers
        const policy = yield* PolicyService
        const canOwner = yield* policy.can("team-1", "u-owner", "owner")
        const canAdmin = yield* policy.can("team-1", "u-owner", "admin")
        const adminAsOwner = yield* policy.can("team-1", "u-admin", "owner")
        return { canOwner, canAdmin, adminAsOwner }
      }).pipe(Effect.provide(TestLayer)),
    )
    expect(result.canOwner).toBe(true)
    expect(result.canAdmin).toBe(true)
    expect(result.adminAsOwner).toBe(false)
  })

  it("require fails with NotAuthorized for non-member", async () => {
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembers
        const policy = yield* PolicyService
        return yield* policy.require("team-1", "ghost", "read")
      }).pipe(
        Effect.provide(TestLayer),
        Effect.catchTag("NotAuthorized", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("NotAuthorized")
  })
})
