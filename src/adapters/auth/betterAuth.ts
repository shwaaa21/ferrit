import { randomUUID } from "node:crypto"
import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import type { NodePgDatabase } from "drizzle-orm/node-postgres"
import { accounts, sessions, teamMembers, teams, users, verifications } from "../persistence/drizzle/schema.ts"
import type { FerritSchema } from "../persistence/drizzle/Db.ts"

export interface AuthEnv {
  readonly secret: string
  readonly baseURL: string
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
                name: `${user.email}'s team`,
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
