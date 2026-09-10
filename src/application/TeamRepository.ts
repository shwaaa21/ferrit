import { Context, Effect, Layer, Option } from "effect"
import type { Team } from "../domain/Team.ts"
import type { RepositoryError } from "../domain/errors.ts"

export class TeamRepository extends Context.Service<TeamRepository, {
  readonly create: (team: Team) => Effect.Effect<Team, RepositoryError>
  readonly findById: (id: string) => Effect.Effect<Option.Option<Team>, RepositoryError>
  readonly listByUserId: (userId: string) => Effect.Effect<ReadonlyArray<Team>, RepositoryError>
}>()("ferrit/TeamRepository") {
  static readonly layerInMemory = Layer.effect(
    TeamRepository,
    Effect.sync(() => {
      const store = new Map<string, Team>()
      return TeamRepository.of({
        create: (team) =>
          Effect.sync(() => {
            store.set(team.id, team)
            return team
          }),
        findById: (id) => {
          const v = store.get(id) ?? null
          return Effect.succeed(v === null ? Option.none() : Option.some(v))
        },
        listByUserId: (userId) =>
          Effect.succeed(
            Array.from(store.values()).filter((t) => t.ownerId === userId),
          ),
      })
    }),
  )
}
