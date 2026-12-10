/// <reference types="node" />
// Serves the browser tests' fixture shop on http://127.0.0.1:4599 so the
// example auto tests can be run locally: pnpm autotest:fixture, then
// pnpm autotest:run examples/auto-tests/shop.autotest
import { startFixtureSite } from "../test/browser/fixtureSite.ts"

const site = await startFixtureSite(Number(process.env["FIXTURE_PORT"] ?? 4599))
console.log(`[ferrit] fixture shop on ${site.url} (Ctrl+C to stop)`)
process.on("SIGINT", () => void site.close().then(() => process.exit(0)))
