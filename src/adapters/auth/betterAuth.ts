import { randomUUID } from "node:crypto"
import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import type { NodePgDatabase } from "drizzle-orm/node-postgres"
import { accounts, deliveryGroupDestinations, deliveryGroups, sessions, teamMembers, teams, users, verifications } from "../persistence/drizzle/schema.ts"
import { DEFAULT_GROUP_NAME } from "../../domain/DeliveryGroup.ts"
import type { FerritSchema } from "../persistence/drizzle/Db.ts"

export interface AuthEnv {
  readonly secret: string
  readonly baseURL: string
}

/** Display name for a signup's personal team — prefers the user's name over email. */
export const personalTeamName = (name: string | null | undefined, email: string): string => {
  const display = name?.trim() ?? ""
  return `${display.length > 0 ? display : email}'s team`
}

/** Creates the BetterAuth instance on our Postgres. Email verification is deferred per spec. */
export const createAuth = (db: NodePgDatabase<FerritSchema>, env: AuthEnv) =>
  betterAuth({
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: users, session: sessions, account: accounts, verification: verifications },
    }),
    secret: env.secret,
    baseURL: env.baseURL,
    trustedOrigins: ["http://localhost:5173", "http://127.0.0.1:5173"],
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      minPasswordLength: 8,
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            const now = new Date().toISOString()
            const teamId = randomUUID()
            try {
              await db.insert(teams).values({
                id: teamId,
                name: personalTeamName(user.name, user.email),
                ownerId: user.id,
                createdAt: now,
                updatedAt: now,
              })
              await db.insert(teamMembers).values({
                teamId,
                userId: user.id,
                role: "owner",
                createdAt: now,
              })
              // Alerts go somewhere from the first monitor: the owner, through
              // the team's Default delivery group (ADR-022).
              const groupId = randomUUID()
              await db.insert(deliveryGroups).values({
                id: groupId,
                teamId,
                name: DEFAULT_GROUP_NAME,
                addToNewMonitors: true,
                createdAt: now,
                updatedAt: now,
              })
              await db.insert(deliveryGroupDestinations).values({
                id: randomUUID(),
                groupId,
                kind: "email",
                address: user.email.toLowerCase(),
                createdAt: now,
              })
            } catch (cause) {
              // Signup already committed; listing falls back to owner query.
              console.error("Personal team bootstrap failed", cause)
            }
          },
        },
      },
    },
  })

export type FerritAuth = ReturnType<typeof createAuth>
