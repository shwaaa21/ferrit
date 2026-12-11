/// <reference types="node" />
// A browser worker: `pnpm worker`. Runs queued auto tests with its own
// browsers, alongside an API server started with AUTO_TEST_WORKER=external.
// Reads the same environment as the API (DATABASE_URL, SECRETS_ENCRYPTION_KEY,
// AUTO_TEST_BROWSERS, AUTO_TEST_MAX_CONCURRENT_RUNS, AUTO_TEST_PER_TEAM).
// On SIGTERM it stops claiming and lets runs in progress finish (up to 5
// minutes) before it exits; anything cut off goes back on the queue.
import { existsSync } from "node:fs"
import { autoTestOptionsFromEnv } from "../src/adapters/http/server.ts"
import { startWorker } from "../src/adapters/worker/startWorker.ts"

const envFile = new URL("../.env", import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)

const databaseUrl = process.env["DATABASE_URL"]
if (databaseUrl === undefined || databaseUrl === "") throw new Error("worker requires DATABASE_URL")
const options = autoTestOptionsFromEnv(process.env)
if (options.autoTests === false || options.autoTests === undefined) throw new Error("worker needs auto tests enabled (AUTO_TESTS_ENABLED)")

const worker = await startWorker({
  databaseUrl,
  autoTests: options.autoTests,
  ...(options.secretsEncryptionKey === undefined ? {} : { secretsEncryptionKey: options.secretsEncryptionKey }),
  ...(options.artifacts === undefined ? {} : { artifacts: options.artifacts }),
})
console.log(`[ferrit] browser worker started (${options.autoTests.maxConcurrentRuns ?? 1} at once)`)

let closing = false
const shutdown = (): void => {
  if (closing) return
  closing = true
  console.log("[ferrit] worker stopping: finishing runs in progress")
  worker.close().then(() => process.exit(0), () => process.exit(1))
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
