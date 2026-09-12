import { Effect, Layer, Option } from "effect"
import { Team } from "../../domain/Team.ts"
import { TeamRepository } from "../../application/TeamRepository.ts"
import { Sqlite } from "./Sqlite.ts"
import { fromIso, toIso } from "./rows.ts"

interface TeamRow {
  readonly id: string
  readonly name: string
  readonly owner_id: string
  readonly created_at: string
  readonly updated_at: string
}

const toTeam = (row: TeamRow): Team =>
  new Team({
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    createdAt: fromIso(row.created_at),
    updatedAt: fromIso(row.updated_at),
  })

export const SqliteTeamRepositoryLayer = Layer.effect(
  TeamRepository,
  Effect.gen(function*() {
    const db = yield* Sqlite
    return TeamRepository.of({
      create: (team) =>
        db.run(
          "INSERT INTO teams (id, name, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
          [team.id, team.name, team.ownerId, toIso(team.createdAt), toIso(team.updatedAt)],
        ).pipe(Effect.as(team)),
      findById: (id) =>
        db.get<TeamRow>("SELECT * FROM teams WHERE id = ?", [id]).pipe(
          Effect.map((row) => (row === null ? Option.none() : Option.some(toTeam(row)))),
        ),
      listByUserId: (userId) =>
        db.all<TeamRow>("SELECT * FROM teams WHERE owner_id = ?", [userId]).pipe(
          Effect.map((rows) => rows.map(toTeam)),
        ),
    })
  }),
)
