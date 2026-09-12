import { and, eq } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { TeamMember } from "../../../domain/TeamMember.ts"
import type { TeamRole } from "../../../domain/TeamMember.ts"
import { TeamMemberRepository } from "../../../application/TeamMemberRepository.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { teamMembers } from "./schema.ts"
import { fromIso, toIso } from "./rows.ts"

type TeamMemberRow = typeof teamMembers.$inferSelect

const toMember = (row: TeamMemberRow): TeamMember =>
  new TeamMember({
    teamId: row.teamId,
    userId: row.userId,
    role: row.role as TeamRole,
    createdAt: fromIso(row.createdAt),
  })

export const DrizzleTeamMemberRepositoryLayer = Layer.effect(
  TeamMemberRepository,
  Effect.gen(function*() {
    const db = yield* Db
    return TeamMemberRepository.of({
      create: (member) =>
        attempt("TeamMemberRepository.create", () =>
          db.insert(teamMembers).values({
            teamId: member.teamId,
            userId: member.userId,
            role: member.role,
            createdAt: toIso(member.createdAt),
          })).pipe(Effect.as(member)),
      findByTeamAndUser: (teamId, userId) =>
        attempt(
          "TeamMemberRepository.findByTeamAndUser",
          () =>
            db.select().from(teamMembers).where(
              and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)),
            ),
        ).pipe(
          Effect.map((rows) => (rows.length === 0 ? Option.none() : Option.some(toMember(rows[0] as TeamMemberRow)))),
        ),
      listByTeamId: (teamId) =>
        attempt("TeamMemberRepository.listByTeamId", () =>
          db.select().from(teamMembers).where(eq(teamMembers.teamId, teamId))).pipe(
            Effect.map((rows) => rows.map(toMember)),
          ),
      listByUserId: (userId) =>
        attempt("TeamMemberRepository.listByUserId", () =>
          db.select().from(teamMembers).where(eq(teamMembers.userId, userId))).pipe(
            Effect.map((rows) => rows.map(toMember)),
          ),
    })
  }),
)
