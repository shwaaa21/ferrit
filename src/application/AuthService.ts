import { Context, Effect, Layer, Schema } from "effect"
import { EmailSchema, PasswordSchema, User } from "../domain/User.ts"
import { Team } from "../domain/Team.ts"
import { TeamMember } from "../domain/TeamMember.ts"
import { Conflict, NotAuthenticated, RepositoryError, ValidationError } from "../domain/errors.ts"
import { Clock } from "./Clock.ts"
import { IdGenerator } from "./IdGenerator.ts"
import { PasswordHasher } from "./PasswordHasher.ts"
import { TeamMemberRepository } from "./TeamMemberRepository.ts"
import { TeamRepository } from "./TeamRepository.ts"
import { UserRepository } from "./UserRepository.ts"

export interface SignUpInput {
  readonly email: string
  readonly password: string
}

export interface SignUpResult {
  readonly user: User
  readonly team: Team
  readonly membership: TeamMember
}

export class AuthService extends Context.Service<AuthService, {
  readonly signUp: (input: SignUpInput) => Effect.Effect<SignUpResult, ValidationError | Conflict | RepositoryError>
  readonly signIn: (input: SignUpInput) => Effect.Effect<User, ValidationError | NotAuthenticated | RepositoryError>
}>()("ferrit/AuthService") {
  static readonly layer = Layer.effect(
    AuthService,
    Effect.gen(function*() {
      const userRepo = yield* UserRepository
      const teamRepo = yield* TeamRepository
      const memberRepo = yield* TeamMemberRepository
      const hasher = yield* PasswordHasher
      const clock = yield* Clock
      const ids = yield* IdGenerator

      const signUp = Effect.fn("AuthService.signUp")(function*(input: SignUpInput) {
        const email = yield* Schema.decodeUnknownEffect(EmailSchema)(input.email).pipe(
          Effect.mapError(
            (cause) =>
              new ValidationError({
                field: "email",
                message: "Invalid email",
                issues: [cause],
              }),
          ),
        )

        yield* Schema.decodeUnknownEffect(PasswordSchema)(input.password).pipe(
          Effect.mapError(
            (cause) =>
              new ValidationError({
                field: "password",
                message: "Password must be at least 8 characters",
                issues: [cause],
              }),
          ),
        )

        const existing = yield* userRepo.findByEmail(email)
        if (existing._tag === "Some") {
          return yield* new Conflict({ message: "Email already registered" })
        }

        const now = yield* clock.now

        const userId = yield* ids.generate
        const teamId = yield* ids.generate

        const hashed = yield* hasher.hash(input.password)

        const user = new User({
          id: userId,
          email,
          createdAt: now,
        })

        yield* userRepo.create(user, hashed)

        const team = new Team({
          id: teamId,
          name: `${email}'s team`,
          ownerId: userId,
          createdAt: now,
          updatedAt: now,
        })

        yield* teamRepo.create(team)

        const membership = new TeamMember({
          teamId,
          userId,
          role: "owner",
          createdAt: now,
        })

        yield* memberRepo.create(membership)

        return { user, team, membership }
      })

      const signIn = Effect.fn("AuthService.signIn")(function*(input: SignUpInput) {
        const email = yield* Schema.decodeUnknownEffect(EmailSchema)(input.email).pipe(
          Effect.mapError(
            (cause) =>
              new ValidationError({
                field: "email",
                message: "Invalid email",
                issues: [cause],
              }),
          ),
        )
        const recordOpt = yield* userRepo.findByEmail(email)
        if (recordOpt._tag === "None") {
          return yield* new NotAuthenticated({ message: "Invalid email or password" })
        }
        const record = recordOpt.value
        const ok = yield* hasher.verify(input.password, record.hashedPassword)
        if (!ok) {
          return yield* new NotAuthenticated({ message: "Invalid email or password" })
        }
        return record.user
      })

      return AuthService.of({ signUp, signIn })
    }),
  )
}
