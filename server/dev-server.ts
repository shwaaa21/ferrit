/// <reference types="node" />
import { existsSync, readFileSync } from "node:fs"
import { Effect } from "effect"
import { startTicker, tickerConfigFromEnv } from "../src/cron/ticker.ts"
import { autoTestOptionsFromEnv, startServer } from "../src/adapters/http/server.ts"

/**
 * Dev API entry: `npm run dev:api` (plus `npm run dev` for the UI).
 * Vite proxies `/api/*` here, so browser fetches stay same-origin and carry
 * the BetterAuth session cookie. No new deps: runs on Node type-stripping.
 */

/** Minimal .env loader for local dev (no external deps). Never logs values. */
const loadEnvFile = (path: string): void => {
  if (!existsSync(path)) {
    return
  }
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim())
    if (match?.[1] !== undefined && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^"|"$/g, "")
    }
  }
}

const requireEnv = (name: string): string => {
  const value = process.env[name]
  if (value === undefined || value.length === 0) {
    throw new Error(`dev:api requires ${name} (check app/.env)`)
  }
  return value
}

loadEnvFile(new URL("../.env", import.meta.url).pathname)

const port = Number(process.env["PORT"] ?? 3000)
if (!Number.isInteger(port) || port <= 0) {
  throw new Error(`dev:api requires a valid PORT, got ${process.env["PORT"] ?? ""}`)
}
const publicUrl = process.env["DEV_PUBLIC_URL"] ?? process.env["BETTER_AUTH_URL"] ?? "http://localhost:5173"

const server = await startServer({
  port,
  databaseUrl: requireEnv("DATABASE_URL"),
  secret: requireEnv("BETTER_AUTH_SECRET"),
  baseURL: publicUrl,
  ...autoTestOptionsFromEnv(process.env),
})
console.log(`[ferrit] api listening on ${server.baseUrl} (public ${publicUrl})`)

const tickerConfig = tickerConfigFromEnv(process.env)
const ticker = tickerConfig.enabled
  ? startTicker(() => Effect.promise(() => server.tick()), { intervalMs: tickerConfig.intervalMs })
  : undefined
if (ticker !== undefined) {
  console.log(`[ferrit] checker ticker every ${tickerConfig.intervalMs}ms`)
}

const shutdown = (): void => {
  ticker?.stop()
  server.close().then(
    () => process.exit(0),
    () => process.exit(1),
  )
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
