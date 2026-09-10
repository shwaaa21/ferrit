import { Context, Effect, Layer } from "effect"
import { Team } from "../domain/Team.ts"
import { TeamMember } from "../domain/TeamMember.ts"
import { RepositoryError, ValidationError } from "../domain/errors.ts"
import { Clock } from "./Clock.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"
import { TeamRepository } from "./TeamRepository.ts"

export const TeamService = Context.Service<{
  readonly createTeam: (input: { name: string; ownerId: string }) => Effect.Effect<Team, ValidationError | RepositoryError>
  readonly listForUser: (userId: string) => Effect.Effect<ReadonlyArray<Team>, RepositoryError>
}>("ferrit/TeamService")

export const TeamServiceLive = Layer.effect(
  TeamService,
  Effect.gen(function*() {
    const teamRepo = yield* TeamRepository
    const memberRepo = yield* TeamMemberRepository
    const clock = yield* Clock
    const ids = yield* IdGenerator

    const createTeam = Effect.fn("TeamService.createTeam")(function*(input: { name: string; ownerId: string }) {
      const trimmed = input.name.trim()
      if (trimmed.length === 0 || trimmed.length > 60) {
        return yield* new ValidationError({
          field: "name",
          message: "Team name must be 1-60 characters",
        })
      }

      const now = yield* clock.now

      const teamId = yield* ids.generate

      const team = new Team({
        id: teamId,
        name: trimmed,
        ownerId: input.ownerId,
        createdAt: now,
        updatedAt: now,
      })

      yield* teamRepo.create(team)

      const membership = new TeamMember({
        teamId,
        userId: input.ownerId,
        role: "owner",
        createdAt: now,
      })
      yield* memberRepo.create(membership)

      return team
    })

    const listForUser = Effect.fn("TeamService.listForUser")(function*(userId: string) {
      const memberships = yield* memberRepo.listByUserId(userId)
      if (memberships.length === 0) {
        return yield* teamRepo.listByUserId(userId)
      }
      const teams: Array<Team> = []
      for (const m of memberships) {
        const opt = yield* teamRepo.findById(m.teamId)
        if (opt._tag === "Some") {
          teams.push(opt.value)
        }
      }
      return teams
    })

    return { createTeam, listForUser }
  }),
)
