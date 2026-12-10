import { describe, expect, it } from "vitest"
import { DateTime, Effect, Exit, Layer, Redacted } from "effect"
import { TeamMember } from "../../domain/TeamMember.ts"
import { Clock } from "../Clock.ts"
import { PolicyService } from "../PolicyService.ts"
import { TeamMemberRepository } from "../TeamMemberRepository.ts"
import { SecretStore } from "./SecretStore.ts"
import { TeamSecretsService } from "./TeamSecretsService.ts"

const Base = Layer.mergeAll(TeamMemberRepository.layerInMemory, SecretStore.layerInMemory, Clock.layerFixed("2026-12-10T10:00:00Z"))
const TestLayer = TeamSecretsService.layer.pipe(Layer.provideMerge(PolicyService.layer.pipe(Layer.provideMerge(Base))))

const seed = Effect.gen(function*() {
  const repo = yield* TeamMemberRepository
  const now = DateTime.makeUnsafe(new Date("2026-01-01T00:00:00Z"))
  yield* repo.create(new TeamMember({ teamId: "t1", userId: "admin", role: "admin", createdAt: now }))
  yield* repo.create(new TeamMember({ teamId: "t1", userId: "member", role: "member", createdAt: now }))
})

const run = <A, E>(program: Effect.Effect<A, E, TeamSecretsService | SecretStore | TeamMemberRepository>) =>
  Effect.runPromiseExit(Effect.gen(function*() {
    yield* seed
    return yield* program
  }).pipe(Effect.provide(TestLayer)))

const secret = (value: string) => Redacted.make(value)

describe("TeamSecretsService", () => {
  it("lets an admin set a secret, lists names without values, and resolves the value for runs", async () => {
    const exit = await run(Effect.gen(function*() {
      const service = yield* TeamSecretsService
      yield* service.set("t1", "SHOP_PASSWORD", secret("hunter2"), "admin")
      const listed = yield* service.list("t1", "member")
      const resolved = yield* (yield* SecretStore).resolve("t1", ["SHOP_PASSWORD", "MISSING"])
      return { listed, resolved }
    }))
    if (!Exit.isSuccess(exit)) throw new Error(JSON.stringify(exit.cause))
    expect(exit.value.listed.map((s) => [s.name, s.updatedByUserId])).toEqual([["SHOP_PASSWORD", "admin"]])
    expect(JSON.stringify(exit.value.listed)).not.toContain("hunter2")
    expect([...exit.value.resolved.keys()]).toEqual(["SHOP_PASSWORD"])
  })

  it("only lets admins set or remove secrets", async () => {
    const set = await run(Effect.gen(function*() {
      return yield* (yield* TeamSecretsService).set("t1", "SHOP_PASSWORD", secret("x"), "member")
    }))
    expect(Exit.isFailure(set) && JSON.stringify(set.cause)).toContain("NotAuthorized")
    const outsider = await run(Effect.gen(function*() {
      return yield* (yield* TeamSecretsService).list("t1", "stranger")
    }))
    expect(Exit.isFailure(outsider) && JSON.stringify(outsider.cause)).toContain("NotAuthorized")
  })

  it("checks names and values", async () => {
    const badName = await run(Effect.gen(function*() {
      return yield* (yield* TeamSecretsService).set("t1", "shop password", secret("x"), "admin")
    }))
    expect(Exit.isFailure(badName) && JSON.stringify(badName.cause)).toContain("Secret names use capital letters")
    const empty = await run(Effect.gen(function*() {
      return yield* (yield* TeamSecretsService).set("t1", "EMPTY", secret(""), "admin")
    }))
    expect(Exit.isFailure(empty) && JSON.stringify(empty.cause)).toContain("must be 1-4096 characters")
  })

  it("removes a secret, and says when there was none", async () => {
    const exit = await run(Effect.gen(function*() {
      const service = yield* TeamSecretsService
      yield* service.set("t1", "TOKEN", secret("abc"), "admin")
      yield* service.remove("t1", "TOKEN", "admin")
      return yield* Effect.exit(service.remove("t1", "TOKEN", "admin"))
    }))
    expect(Exit.isSuccess(exit) && Exit.isFailure(exit.value) && JSON.stringify(exit.value.cause)).toContain("NotFound")
  })
})
