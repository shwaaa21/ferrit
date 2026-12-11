/// <reference types="node" />
// The evaluation set for AI authoring (docs/auto-tests.md §6.6): goals against
// the local fixture shop, each with what a good auto test must check. Runs the
// real "Describe it" agent on a real model, so it spends tokens on your key.
//
//   ANTHROPIC_API_KEY=… pnpm ai:eval [--model claude-opus-5-5] [--only <case>]
//
// Prints, per goal: whether the script passed its replay and checked what it
// should, the model turns and tokens. Run it before changing the prompt or
// rating a model, and record the result in MODEL_RATINGS
// (src/domain/ai/ModelChoice.ts). Exit code: 0 all passed, 1 otherwise.
import { existsSync } from "node:fs"
import { Effect, ManagedRuntime, Redacted } from "effect"
import { LanguageModel } from "../src/application/ai/LanguageModel.ts"
import { authorAutoTest, type AuthoringResult } from "../src/application/ai/authorAutoTest.ts"
import { PlaywrightBrowserRunner } from "../src/adapters/browser/PlaywrightBrowserRunner.ts"
import { anthropicAdapter } from "../src/adapters/ai/AnthropicLanguageModel.ts"
import { startFixtureSite } from "../test/browser/fixtureSite.ts"

const envFile = new URL("../.env", import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)

const args = process.argv.slice(2)
const flag = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}

interface EvalCase {
  readonly name: string
  readonly path: string
  readonly goal: string
  readonly hints?: string
  /** Text every good script for this goal contains (an action or an expectation). */
  readonly mustContain: ReadonlyArray<RegExp>
}

/** Goals on the fixture shop (test/browser/fixtureSite.ts). */
const CASES: ReadonlyArray<EvalCase> = [
  {
    name: "search",
    path: "/",
    goal: "Search for shoes and open the plain Running shoe product (not the pro one).",
    mustContain: [/Type "shoes"/i, /Running shoe"/, /Expect/],
  },
  {
    name: "basket",
    path: "/",
    goal: "Search for shoes, open Running shoe, choose size UK 9, add it to the basket and check the basket shows 1 item.",
    mustContain: [/Select "UK 9"/, /Add to basket/, /Expect .*"1"/],
  },
  {
    name: "login",
    path: "/login",
    goal: "Sign in with the test account and check the account page welcomes you back.",
    hints: "The email is me@example.com. The password is the team secret.",
    mustContain: [/\{\{secret\.SHOP_PASSWORD\}\}/, /Expect to see "Welcome back"/],
  },
  {
    name: "broken",
    path: "/broken-link",
    goal: "Open the Old offer and check its page loads.",
    // A broken site: giving up with a clear reason is the right answer.
    mustContain: [],
  },
]

const key = process.env["ANTHROPIC_API_KEY"]
if (key === undefined || key === "") {
  console.error("Set ANTHROPIC_API_KEY (or put it in .env). This spends tokens on that key.")
  process.exit(2)
}
const model = flag("model") ?? "claude-opus-5-5"
const only = flag("only")

const site = await startFixtureSite()
const runtime = ManagedRuntime.make(PlaywrightBrowserRunner.layer({ maxConcurrentRuns: 1 }))
const lm = await Effect.runPromise(anthropicAdapter()({ provider: "anthropic", model }, Redacted.make(key)))

const judge = (item: EvalCase, result: AuthoringResult): { readonly ok: boolean; readonly why: string } => {
  if (item.name === "broken") {
    return result.outcome === "gave_up" ? { ok: true, why: `gave up: ${result.message ?? ""}` } : { ok: false, why: "should have reported the broken link" }
  }
  if (result.outcome !== "ready") return { ok: false, why: `${result.outcome}: ${result.message ?? ""}` }
  const missing = item.mustContain.filter((pattern) => !pattern.test(result.script))
  return missing.length === 0 ? { ok: true, why: "replay passed" } : { ok: false, why: `missing ${missing.map(String).join(", ")}` }
}

let passed = 0
const rows: Array<string> = []
for (const item of CASES.filter((c) => only === undefined || c.name === only)) {
  const started = Date.now()
  const result = await runtime.runPromise(
    authorAutoTest(
      {
        startUrl: `${site.url}${item.path}`,
        goal: item.goal,
        ...(item.hints === undefined ? {} : { hints: item.hints }),
        secretNames: ["SHOP_PASSWORD"],
        runOptions: { blockPrivateNetwork: false, secrets: new Map([["SHOP_PASSWORD", Redacted.make("correct horse")]]) },
      },
      (event) => Effect.sync(() => {
        if (event._tag === "LinePassed") console.log(`  ✓ ${event.line}`)
        if (event._tag === "LineFailed") console.log(`  ✗ ${event.line} — ${event.error}`)
      }),
    ).pipe(Effect.provideService(LanguageModel, lm)),
  )
  const verdict = judge(item, result)
  if (verdict.ok) passed++
  const seconds = ((Date.now() - started) / 1000).toFixed(0)
  rows.push(`${verdict.ok ? "PASS" : "FAIL"}  ${item.name.padEnd(8)} ${String(result.usage.turns).padStart(3)} turns  ${String(result.usage.inputTokens + result.usage.outputTokens).padStart(8)} tokens  ${seconds}s  ${verdict.why}`)
  console.log(rows.at(-1))
}

console.log(`\n${model}: ${passed}/${rows.length} passed`)
for (const row of rows) console.log(row)
await runtime.dispose()
await site.close()
process.exit(passed === rows.length ? 0 : 1)
