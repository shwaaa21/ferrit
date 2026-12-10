/// <reference types="node" />
// Serves the browser tests' fixture shop on http://127.0.0.1:4599 so the
// example journeys can be run locally: pnpm journey:fixture, then
// pnpm journey:run examples/journeys/shop.journey
import { startFixtureSite } from "../test/browser/fixtureSite.ts"

const site = await startFixtureSite(Number(process.env["FIXTURE_PORT"] ?? 4599))
console.log(`[ferrit] fixture shop on ${site.url} (Ctrl+C to stop)`)
process.on("SIGINT", () => void site.close().then(() => process.exit(0)))
