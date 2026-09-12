import { Effect, Layer, Option } from "effect"
import { TeamMember } from "../../domain/TeamMember.ts"
import type { TeamRole } from "../../domain/TeamMember.ts"
import { TeamMemberRepository } from "../../application/TeamMemberRepository.ts"
import { Sqlite } from "./Sqlite.ts"
import { fromIso, toIso } from "./rows.ts"

interface TeamMemberRow {
  readonly team_id: string
  readonly user_id: string
  readonly role: TeamRole
  readonly created_at: string
}

const toMember = (row: TeamMemberRow): TeamMember =>
  new TeamMember({
    teamId: row.team_id,
    userId: row.user_id,
    role: row.role,
    createdAt: fromIso(row.created_at),
  })

export const SqliteTeamMemberRepositoryLayer = Layer.effect(
  TeamMemberRepository,
  Effect.gen(function*() {
    const db = yield* Sqlite
    return TeamMemberRepository.of({
      create: (member) =>
        db.run(
          "INSERT INTO team_members (team_id, user_id, role, created_at) VALUES (?, ?, ?, ?)",
          [member.teamId, member.userId, member.role, toIso(member.createdAt)],
        ).pipe(Effect.as(member)),
      findByTeamAndUser: (teamId, userId) =>
        db.get<TeamMemberRow>("SELECT * FROM team_members WHERE team_id = ? AND user_id = ?", [teamId, userId]).pipe(
          Effect.map((row) => (row === null ? Option.none() : Option.some(toMember(row)))),
        ),
      listByTeamId: (teamId) =>
        db.all<TeamMemberRow>("SELECT * FROM team_members WHERE team_id = ?", [teamId]).pipe(
          Effect.map((rows) => rows.map(toMember)),
        ),
      listByUserId: (userId) =>
        db.all<TeamMemberRow>("SELECT * FROM team_members WHERE user_id = ?", [userId]).pipe(
          Effect.map((rows) => rows.map(toMember)),
        ),
    })
  }),
)
