/// <reference types="node" />
// Runs an auto test script file in a real browser and prints the result.
//
//   pnpm autotest:run <file> [--browser chromium|firefox|webkit] [--device desktop|laptop|tablet|mobile]
//                           [--headed] [--timeout <seconds per action>] [--out <dir>] [--block-private]
//
// Secrets come from the environment (or .env): {{secret.SHOP_PASSWORD}} reads
// FERRIT_SECRET_SHOP_PASSWORD. Screenshots and result.json are written to
// --out (default autotest-results/<time>/). Exit code: 0 passed, 1 failed,
// 2 the script doesn't parse or the runner couldn't start.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Effect, Exit, Redacted } from "effect"
import { BROWSERS, BrowserRunner, DEVICES, type BrowserName, type Device } from "../src/application/autotest/BrowserRunner.ts"
import { PlaywrightBrowserRunner } from "../src/adapters/browser/PlaywrightBrowserRunner.ts"
import { parseAutoTestScript } from "../src/domain/autotest/parseAutoTestScript.ts"
import { hasErrors } from "../src/domain/autotest/AutoTestScript.ts"
import { summarizeResult, type AutoTestResult } from "../src/domain/autotest/AutoTestResult.ts"

const envFile = new URL("../.env", import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}
const file = args.find((arg, i) => !arg.startsWith("--") && !(i > 0 && (args[i - 1] ?? "").startsWith("--") && args[i - 1] !== "--headed"))
const color = process.stdout.isTTY ? (code: number, text: string) => `\u001b[${code}m${text}\u001b[0m` : (_: number, text: string) => text
const fail = (message: string): never => {
  console.error(message)
  process.exit(2)
}

if (file === undefined) fail("Usage: pnpm autotest:run <file> [--browser chromium|firefox|webkit] [--device desktop|laptop|tablet|mobile] [--headed] [--timeout <s>] [--out <dir>]")
const path = file as string
if (!existsSync(path)) fail(`No such file: ${path}`)

const browser = (flag("browser") ?? "chromium") as BrowserName
if (!(BROWSERS as ReadonlyArray<string>).includes(browser)) fail(`--browser must be one of ${BROWSERS.join(", ")}`)
const device = (flag("device") ?? "desktop") as Device
if (!(DEVICES as ReadonlyArray<string>).includes(device)) fail(`--device must be one of ${DEVICES.join(", ")}`)
const timeout = flag("timeout")

const parsed = parseAutoTestScript(readFileSync(path, "utf8"))
for (const issue of parsed.issues) {
  console.log(issue.severity === "error" ? color(31, `error  ${issue.message}`) : color(33, `warning  ${issue.message}`))
}
if (hasErrors(parsed)) process.exit(2)

const secrets = new Map(
  Object.entries(process.env)
    .filter(([key, value]) => key.startsWith("FERRIT_SECRET_") && value !== undefined)
    .map(([key, value]) => [key.slice("FERRIT_SECRET_".length), Redacted.make(value as string)] as const),
)

const program = Effect.gen(function*() {
  const runner = yield* BrowserRunner
  return yield* runner.run(parsed.script, {
    browser,
    device,
    secrets,
    // A local tool: private addresses (localhost, your LAN) are allowed unless --block-private.
    blockPrivateNetwork: args.includes("--block-private"),
    ...(timeout === undefined ? {} : { actionTimeoutMs: Number(timeout) * 1000 }),
  })
}).pipe(Effect.provide(PlaywrightBrowserRunner.layer({ browsers: [browser], headless: !args.includes("--headed") })))

const exit = await Effect.runPromiseExit(program)
if (Exit.isFailure(exit)) {
  console.error(color(31, "The runner couldn't run this auto test:"), JSON.stringify(exit.cause))
  process.exit(2)
}
const result: AutoTestResult = exit.value

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`
console.log(color(2, `\n${path} · ${result.browser ?? browser} · ${device}`))
for (const step of result.steps) {
  if (step.title !== undefined) console.log(`\n${color(1, `# ${step.title}`)}`)
  for (const action of step.actions) {
    const mark = action.status === "passed" ? color(32, "✓") : action.status === "failed" ? color(31, "✗") : color(2, "–")
    const text = action.status === "skipped" ? color(2, action.description) : action.description
    console.log(`  ${mark} ${String(action.line).padStart(3)}  ${text}${action.status === "skipped" ? "" : color(2, `  ${seconds(action.durationMs)}`)}`)
    for (const note of action.notes) console.log(color(2, `          ${note}`))
    if (action.error !== undefined) console.log(color(31, `          ${action.error}`))
  }
}

const out = flag("out") ?? join("autotest-results", new Date().toISOString().replace(/[:.]/g, "-"))
mkdirSync(out, { recursive: true })
for (const shot of result.screenshots) writeFileSync(join(out, `${shot.name}-line-${shot.line}.png`), shot.png)
writeFileSync(join(out, "result.json"), JSON.stringify({ ...result, screenshots: result.screenshots.map(({ name, line }) => ({ name, line })) }, null, 2))

console.log(`\n${result.status === "passed" ? color(32, summarizeResult(result)) : color(31, summarizeResult(result))}`)
if (result.consoleErrors.length > 0) console.log(color(33, `Console errors (${result.consoleErrors.length}): ${result.consoleErrors.slice(0, 3).join(" | ")}`))
if (result.failedRequests.length > 0) {
  console.log(color(33, `Failed requests (${result.failedRequests.length}): ${result.failedRequests.slice(0, 3).map((r) => `${r.outcome} ${r.url}`).join(" | ")}`))
}
console.log(color(2, `Results: ${out}${result.screenshots.length > 0 ? ` (${result.screenshots.length} screenshot${result.screenshots.length === 1 ? "" : "s"})` : ""}`))
process.exit(result.status === "passed" ? 0 : 1)
