/// <reference types="node" />
// Applies the Drizzle migrations in ./drizzle.
//   pnpm db:migrate         dev database (DATABASE_URL) and test database (TEST_DATABASE_URL, if set)
//   pnpm db:migrate --dev   dev database only
//   pnpm db:migrate --test  test database only
// Reads .env when present; real environment variables win.
import { existsSync } from "node:fs"
import { Pool } from "pg"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { poolConfig } from "../src/adapters/persistence/drizzle/Db.ts"

const envFile = new URL("../.env", import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)

const only = process.argv.includes("--dev") ? "dev" : process.argv.includes("--test") ? "test" : "both"
const targets = [
  { name: "dev", url: process.env["DATABASE_URL"], wanted: only !== "test" },
  { name: "test", url: process.env["TEST_DATABASE_URL"], wanted: only !== "dev" },
].filter((target) => target.wanted)

let failed = false
for (const { name, url } of targets) {
  if (url === undefined || url.length === 0) {
    if (only !== "both" || name === "dev") {
      console.error(`[db:migrate] ${name === "dev" ? "DATABASE_URL" : "TEST_DATABASE_URL"} is not set (copy .env.example to .env)`)
      failed = true
    }
    continue
  }
  const pool = new Pool(poolConfig(url))
  try {
    await migrate(drizzle(pool), { migrationsFolder: new URL("../drizzle", import.meta.url).pathname })
    console.log(`[db:migrate] ${name} database is up to date`)
  } catch (error) {
    console.error(`[db:migrate] ${name} database failed:`, error instanceof Error ? error.message : error)
    failed = true
  } finally {
    await pool.end()
  }
}
process.exitCode = failed ? 1 : 0
