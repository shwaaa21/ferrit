import { eq } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { Team } from "../../../domain/Team.ts"
import { TeamRepository } from "../../../application/TeamRepository.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { teams } from "./schema.ts"
import { fromIso, toIso } from "./rows.ts"

type TeamRow = typeof teams.$inferSelect

const toTeam = (row: TeamRow): Team =>
  new Team({
    id: row.id,
    name: row.name,
    ownerId: row.ownerId,
    createdAt: fromIso(row.createdAt),
    updatedAt: fromIso(row.updatedAt),
  })

export const DrizzleTeamRepositoryLayer = Layer.effect(
  TeamRepository,
  Effect.gen(function*() {
    const db = yield* Db
    return TeamRepository.of({
      create: (team) =>
        attempt("TeamRepository.create", () =>
          db.insert(teams).values({
            id: team.id,
            name: team.name,
            ownerId: team.ownerId,
            createdAt: toIso(team.createdAt),
            updatedAt: toIso(team.updatedAt),
          })).pipe(Effect.as(team)),
      findById: (id) =>
        attempt("TeamRepository.findById", () => db.select().from(teams).where(eq(teams.id, id))).pipe(
          Effect.map((rows) => (rows.length === 0 ? Option.none() : Option.some(toTeam(rows[0] as TeamRow)))),
        ),
      listByUserId: (userId) =>
        attempt("TeamRepository.listByUserId", () => db.select().from(teams).where(eq(teams.ownerId, userId))).pipe(
          Effect.map((rows) => rows.map(toTeam)),
        ),
    })
  }),
)
