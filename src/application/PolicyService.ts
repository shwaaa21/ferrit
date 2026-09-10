import { Context, Effect, Layer } from "effect"
import type { TeamRole } from "../domain/TeamMember.ts"
import { NotAuthorized, RepositoryError } from "../domain/errors.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"

export type PolicyAction = "read" | "write" | "admin" | "owner"

const RANK: Record<TeamRole, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
}

const REQUIRED_RANK: Record<PolicyAction, number> = {
  read: 1,
  write: 2,
  admin: 3,
  owner: 4,
}

export class PolicyService extends Context.Service<PolicyService, {
  readonly can: (
    teamId: string,
    userId: string,
    action: PolicyAction,
  ) => Effect.Effect<boolean, RepositoryError>
  readonly require: (
    teamId: string,
    userId: string,
    action: PolicyAction,
  ) => Effect.Effect<void, NotAuthorized | RepositoryError>
}>()("ferrit/PolicyService") {
  static readonly layer = Layer.effect(
    PolicyService,
    Effect.gen(function*() {
      const members = yield* TeamMemberRepository

      const can = Effect.fn("PolicyService.can")(function*(
        teamId: string,
        userId: string,
        action: PolicyAction,
      ) {
        const opt = yield* members.findByTeamAndUser(teamId, userId)
        if (opt._tag === "None") {
          return false
        }
        return RANK[opt.value.role] >= REQUIRED_RANK[action]
      })

      const require = Effect.fn("PolicyService.require")(function*(
        teamId: string,
        userId: string,
        action: PolicyAction,
      ) {
        const allowed = yield* can(teamId, userId, action)
        if (!allowed) {
          return yield* new NotAuthorized({ resource: "team", resourceId: teamId })
        }
      })

      return PolicyService.of({ can, require })
    }),
  )
}
