import { Schema } from "effect"

export const TeamRole = Schema.Literals(["owner", "admin", "member", "viewer"])
export type TeamRole = typeof TeamRole.Type

export class TeamMember extends Schema.Class<TeamMember>("TeamMember")({
  teamId: Schema.String,
  userId: Schema.String,
  role: TeamRole,
  createdAt: Schema.DateTimeUtc,
}) {}
