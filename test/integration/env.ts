import { existsSync, readFileSync } from "node:fs"

/** Minimal .env loader for integration tests (no external deps). Never logs values. */
export const loadTestEnv = (): void => {
  const path = new URL("../../.env", import.meta.url)
  // No .env in CI: the environment holds everything.
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const match = /^([A-Z_]+)=(.*)$/.exec(line.trim())
      if (match?.[1] !== undefined && process.env[match[1]] === undefined) {
        process.env[match[1]] = match[2].replace(/^"|"$/g, "")
      }
    }
  }
  // Integration tests run against the separate test database when one is
  // configured (see .env.example), so they never write to dev data. This
  // must happen with or without a .env file.
  const testUrl = process.env["TEST_DATABASE_URL"]
  if (testUrl !== undefined && testUrl.length > 0) {
    process.env["DATABASE_URL"] = testUrl
  }
}

export const requireTestEnv = (name: string): string => {
  const value = process.env[name]
  if (value === undefined || value.length === 0) {
    throw new Error(`Integration tests require ${name} (check app/.env)`)
  }
  return value
}
