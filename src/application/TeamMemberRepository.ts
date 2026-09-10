import { Context, Effect, Layer, Option } from "effect"
import type { TeamMember } from "../domain/TeamMember.ts"
import type { RepositoryError } from "../domain/errors.ts"

export class TeamMemberRepository extends Context.Service<TeamMemberRepository, {
  readonly create: (member: TeamMember) => Effect.Effect<TeamMember, RepositoryError>
  readonly findByTeamAndUser: (
    teamId: string,
    userId: string,
  ) => Effect.Effect<Option.Option<TeamMember>, RepositoryError>
  readonly listByTeamId: (teamId: string) => Effect.Effect<ReadonlyArray<TeamMember>, RepositoryError>
  readonly listByUserId: (userId: string) => Effect.Effect<ReadonlyArray<TeamMember>, RepositoryError>
}>()("ferrit/TeamMemberRepository") {
  static readonly layerInMemory = Layer.effect(
    TeamMemberRepository,
    Effect.sync(() => {
      const store = new Map<string, TeamMember>()
      const key = (teamId: string, userId: string) => `${teamId}:${userId}`
      return TeamMemberRepository.of({
        create: (member) =>
          Effect.sync(() => {
            store.set(key(member.teamId, member.userId), member)
            return member
          }),
        findByTeamAndUser: (teamId, userId) => {
          const v = store.get(key(teamId, userId)) ?? null
          return Effect.succeed(v === null ? Option.none() : Option.some(v))
        },
        listByTeamId: (teamId) =>
          Effect.succeed(
            Array.from(store.values()).filter((m) => m.teamId === teamId),
          ),
        listByUserId: (userId) =>
          Effect.succeed(
            Array.from(store.values()).filter((m) => m.userId === userId),
          ),
      })
    }),
  )
}
