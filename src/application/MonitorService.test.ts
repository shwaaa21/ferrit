import { describe, expect, it } from "vitest"
import { DateTime, Effect, Layer } from "effect"
import { TeamMember } from "../domain/TeamMember.ts"
import { Clock } from "./Clock.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { MonitorRepository } from "./MonitorRepository.ts"
import { MonitorService } from "./MonitorService.ts"
import { PolicyService } from "./PolicyService.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"

const makeFullLayer = () => {
  const BaseLayer = Layer.mergeAll(
    MonitorRepository.layerInMemory,
    TeamMemberRepository.layerInMemory,
    Clock.layerFixed("2026-01-01T00:00:00Z"),
    IdGenerator.layerDeterministic,
  )
  const WithPolicy = PolicyService.layer.pipe(Layer.provideMerge(BaseLayer))
  return MonitorService.layer.pipe(Layer.provideMerge(WithPolicy))
}

const seedMembership = (
  teamId: string,
  userId: string,
  role: "owner" | "admin" | "member" | "viewer",
) =>
  Effect.gen(function*() {
    const members = yield* TeamMemberRepository
    const now = DateTime.makeUnsafe(new Date("2026-01-01T00:00:00Z"))
    yield* members.create(new TeamMember({ teamId, userId, role, createdAt: now }))
  })

describe("MonitorService.create", () => {
  it("creates monitor with valid input in team (incl. headers)", async () => {
    const FullLayer = makeFullLayer()
    const monitor = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        const svc = yield* MonitorService
        return yield* svc.create(
          {
            teamId: "team-1",
            name: "My Shop",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
            headers: { Authorization: "Bearer x" },
          },
          "u-member",
        )
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(monitor.name).toBe("My Shop")
    expect(monitor.teamId).toBe("team-1")
    expect(monitor.headers).toEqual({ Authorization: "Bearer x" })
  })

  it("returns ValidationError when url invalid", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        const svc = yield* MonitorService
        return yield* svc.create(
          {
            teamId: "team-1",
            name: "Bad",
            url: "not-a-url",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-member",
        )
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("ValidationError", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("ValidationError")
  })

  it("returns ValidationError when headers invalid", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        const svc = yield* MonitorService
        return yield* svc.create(
          {
            teamId: "team-1",
            name: "Bad headers",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
            headers: { host: "evil.com" },
          },
          "u-member",
        )
      }).pipe(
        Effect.provide(FullLayer),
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

describe("MonitorService authorization", () => {
  it("returns NotAuthorized when actor not in team", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const svc = yield* MonitorService
        return yield* svc.create(
          {
            teamId: "team-1",
            name: "No membership",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "ghost",
        )
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotAuthorized", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("NotAuthorized")
  })

  it("returns NotAuthorized when viewer tries to write", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-viewer", "viewer")
        const svc = yield* MonitorService
        return yield* svc.create(
          {
            teamId: "team-1",
            name: "Viewer write",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-viewer",
        )
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotAuthorized", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("NotAuthorized")
  })

  it("returns NotFound when monitor does not exist", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        const svc = yield* MonitorService
        return yield* svc.getById("missing", "u-member")
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotFound", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("NotFound")
  })
})

describe("MonitorService quota", () => {
  it("returns QuotaExceeded when team already has 50 monitors", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        const svc = yield* MonitorService
        for (let i = 0; i < 50; i++) {
          yield* svc.create(
            {
              teamId: "team-1",
              name: `Monitor ${i}`,
              url: `https://example-${i}.com`,
              intervalMinutes: 5,
              timeoutMs: 10000,
            },
            "u-member",
          )
        }
        return yield* svc.create(
          {
            teamId: "team-1",
            name: "One too many",
            url: "https://example-51.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-member",
        )
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("QuotaExceeded", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("QuotaExceeded")
  }, 20000)
})

describe("MonitorService.remove", () => {
  it("soft-deletes and hides from list and getById (requires admin)", async () => {
    const FullLayer = makeFullLayer()
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        yield* seedMembership("team-1", "u-admin", "admin")
        const svc = yield* MonitorService
        const created = yield* svc.create(
          {
            teamId: "team-1",
            name: "To delete",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-member",
        )
        // member (write) cannot delete
        let memberDeleteTag: string | null = null
        yield* svc.remove(created.id, "u-member").pipe(
          Effect.catchTag("NotAuthorized", (e) =>
            Effect.sync(() => {
              memberDeleteTag = e._tag
              return undefined as never
            }),
          ),
        )
        yield* svc.remove(created.id, "u-admin")
        const list = yield* svc.list("team-1", "u-admin")
        return { id: created.id, memberDeleteTag, listIds: list.map((m) => m.id) }
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.memberDeleteTag).toBe("NotAuthorized")
    expect(result.listIds).not.toContain(result.id)
  })

  it("getById returns NotFound after soft-delete", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-admin", "admin")
        const svc = yield* MonitorService
        const created = yield* svc.create(
          {
            teamId: "team-1",
            name: "Ephemeral",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-admin",
        )
        yield* svc.remove(created.id, "u-admin")
        return yield* svc.getById(created.id, "u-admin")
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotFound", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("NotFound")
  })
})

describe("MonitorService.update", () => {
  it("member can edit name and headers", async () => {
    const FullLayer = makeFullLayer()
    const updated = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        const svc = yield* MonitorService
        const created = yield* svc.create(
          {
            teamId: "team-1",
            name: "Before",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-member",
        )
        return yield* svc.update(
          created.id,
          { name: "After", headers: { "X-Custom": "v" } },
          "u-member",
        )
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(updated.name).toBe("After")
    expect(updated.headers).toEqual({ "X-Custom": "v" })
  })

  it("resets nextCheckAt when interval changes", async () => {
    const FullLayer = makeFullLayer()
    const { DateTime } = await import("effect")
    const updated = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        const svc = yield* MonitorService
        const created = yield* svc.create(
          {
            teamId: "team-1",
            name: "Changing interval",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-member",
        )
        return yield* svc.update(created.id, { intervalMinutes: 15 }, "u-member")
      }).pipe(Effect.provide(FullLayer)),
    )
    const expected = DateTime.makeUnsafe(new Date("2026-01-01T00:15:00Z"))
    expect(DateTime.toDateUtc(updated.nextCheckAt).getTime()).toBe(
      DateTime.toDateUtc(expected).getTime(),
    )
  })

  it("returns ValidationError when update url invalid", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        const svc = yield* MonitorService
        const created = yield* svc.create(
          {
            teamId: "team-1",
            name: "Bad update",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-member",
        )
        return yield* svc.update(created.id, { url: "notaurl" }, "u-member")
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("ValidationError", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("ValidationError")
  })

  it("returns NotAuthorized when viewer tries to update", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        yield* seedMembership("team-1", "u-viewer", "viewer")
        const svc = yield* MonitorService
        const created = yield* svc.create(
          {
            teamId: "team-1",
            name: "Viewer update",
            url: "https://example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-member",
        )
        return yield* svc.update(created.id, { name: "Nope" }, "u-viewer")
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotAuthorized", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("NotAuthorized")
  })

  it("returns NotFound when updating missing monitor", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        const svc = yield* MonitorService
        return yield* svc.update("missing", { name: "x" }, "u-member")
      }).pipe(
        Effect.provide(FullLayer),
        Effect.catchTag("NotFound", (e) => {
          caughtTag = e._tag
          return Effect.succeed(null as unknown as never)
        }),
        Effect.catch(() => Effect.succeed(null as unknown as never)),
      ),
    )
    expect(caughtTag).toBe("NotFound")
  })
})

describe("MonitorService.list scoping", () => {
  it("lists only the current team's monitors and allows viewer reads", async () => {
    const FullLayer = makeFullLayer()
    const result = await Effect.runPromise(
      Effect.gen(function*() {
        yield* seedMembership("team-1", "u-member", "member")
        yield* seedMembership("team-2", "u-member", "member")
        yield* seedMembership("team-1", "u-viewer", "viewer")
        const svc = yield* MonitorService
        yield* svc.create(
          {
            teamId: "team-1",
            name: "T1",
            url: "https://t1.example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-member",
        )
        yield* svc.create(
          {
            teamId: "team-2",
            name: "T2",
            url: "https://t2.example.com",
            intervalMinutes: 5,
            timeoutMs: 10000,
          },
          "u-member",
        )
        const team1 = yield* svc.list("team-1", "u-viewer")
        return team1
      }).pipe(Effect.provide(FullLayer)),
    )
    expect(result.map((m) => m.name)).toEqual(["T1"])
  })

  it("returns NotAuthorized when listing a team the actor is not in", async () => {
    const FullLayer = makeFullLayer()
    let caughtTag: string | null = null
    await Effect.runPromise(
      Effect.gen(function*() {
        const svc = yield* MonitorService
        return yield* svc.list("team-9", "ghost")
      }).pipe(
        Effect.provide(FullLayer),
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
