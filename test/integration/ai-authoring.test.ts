import { randomBytes } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Pool } from "pg"
import type { ModelResponse } from "../../src/application/ai/LanguageModel.ts"
import { startTestServer, type TestServer } from "../../src/adapters/http/server.ts"
import { poolConfig } from "../../src/adapters/persistence/drizzle/Db.ts"
import { startFixtureSite, type FixtureSite } from "../browser/fixtureSite.ts"
import { makeFakeAdapter, makeFakeLanguageModel, replyText } from "../test-layers/FakeLanguageModel.ts"
import { loadTestEnv, requireTestEnv } from "./env.ts"

// "Describe it" end to end over HTTP: Settings → AI with the key stored
// encrypted in Postgres, then an authoring job driving real Chromium through
// the fixture shop. The model is scripted (no provider is called), so this
// checks Ferrit's side: storage, the job, the live browser and the replay.

loadTestEnv()

let server: TestServer
let site: FixtureSite
const runId = Date.now().toString(36)
const usage = { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0 }
const call = (name: string, input: unknown, id: string): ModelResponse => ({ content: [{ type: "tool_call", id, name, input }], stop: "tool_calls", usage })

// Made once the fixture site's address is known.
let fake: ReturnType<typeof makeFakeLanguageModel>

/** An auto test written when the button said "Log in"; the fixture shop now says "Sign in". */
const staleScript = () => `# Sign in
Go to ${site.url}/login
Type "me@example.com" into "Email"
Type "correct horse" into "Password"
Click the button "Log in"
Expect to see "Welcome back"`

beforeAll(async () => {
  site = await startFixtureSite()
  const script = `# Sign in
Go to ${site.url}/login
Type "me@example.com" into "Email"
Type "{{secret.SHOP_PASSWORD}}" into "Password"
Click the button "Sign in"
Expect to see "Welcome back"`
  fake = makeFakeLanguageModel([
    replyText("OK"), // the connection test when the key is saved
    call("run_line", { line: `Go to ${site.url}/login`, note: "Opening the sign-in page" }, "c1"),
    call("run_line", { line: 'Type "me@example.com" into "Email"', note: "Email" }, "c2"),
    call("run_line", { line: 'Type "{{secret.SHOP_PASSWORD}}" into "Password"', note: "Password" }, "c3"),
    call("run_line", { line: 'Click the button "Log in"', note: "Signing in" }, "c4"),
    call("run_line", { line: 'Click the button "Sign in"', note: "Signing in" }, "c5"),
    call("run_line", { line: 'Expect to see "Welcome back"', note: "Checking it worked" }, "c6"),
    call("submit_script", { script, summary: "Checks the test account can sign in.", assumptions: [] }, "c7"),
    // Suggest a fix: the second team's connection test, then the fix.
    replyText("OK"),
    call("propose_fix", { script: staleScript().replace('"Log in"', '"Sign in"'), explanation: "The button Log in is now Sign in." }, "f1"),
    // Triage: the third team's connection test, then its verdict.
    replyText("OK"),
    call("propose_fix", { script: staleScript().replace('"Log in"', '"Sign in"'), explanation: "The button Log in is now Sign in." }, "t1"),
  ])
  server = await startTestServer({
    autoTests: { allowPrivateNetwork: true, maxConcurrentRuns: 1 },
    secretsEncryptionKey: randomBytes(32).toString("base64"),
    aiProviders: { anthropic: makeFakeAdapter(fake.model).adapter },
  })
})

afterAll(async () => {
  await server.close()
  await site.close()
})

const api = async (cookie: string, path: string, init: { method?: string; body?: unknown } = {}) => {
  const res = await fetch(`${server.baseUrl}${path}`, {
    method: init.method ?? "GET",
    headers: { cookie, ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  })
  const text = res.headers.get("content-type")?.includes("json") ? await res.text() : ""
  return { status: res.status, body: text === "" ? undefined : JSON.parse(text) }
}

const signUpWithTeam = async (local: string): Promise<{ cookie: string; teamId: string }> => {
  const res = await fetch(`${server.baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: local, email: `${local}-${runId}@example.com`, password: "password123" }),
  })
  const token = /better-auth\.session_token=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1]
  if (token === undefined) throw new Error("no session cookie")
  const cookie = `better-auth.session_token=${token}`
  const teams = await api(cookie, "/api/teams")
  return { cookie, teamId: (teams.body as Array<{ id: string }>)[0]?.id as string }
}

describe("AI authoring over HTTP", { timeout: 60_000 }, () => {
  it("connects a key, writes an auto test in a real browser, and hands back a replayed script", async () => {
    const { cookie, teamId } = await signUpWithTeam("ai-author")

    // Without a provider, authoring explains what to do.
    const early = await api(cookie, `/api/teams/${teamId}/auto-tests/author`, { method: "POST", body: { startUrl: `${site.url}/login`, goal: "Sign in with the test account" } })
    expect(early.status).toBe(409)
    expect(early.body).toMatchObject({ tag: "AiNotConfigured" })

    const saved = await api(cookie, `/api/teams/${teamId}/ai`, { method: "PUT", body: { provider: "anthropic", model: "claude-opus-5-5", apiKey: "sk-ant-integration-4321" } })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({ settings: { provider: "anthropic", model: "claude-opus-5-5", keyHint: "••••4321", rating: "recommended" } })
    expect(JSON.stringify(saved.body)).not.toContain("integration-4321")

    // The key is encrypted at rest.
    const pool = new Pool(poolConfig(requireTestEnv("TEST_DATABASE_URL")))
    try {
      const rows = await pool.query("select key_ciphertext, key_last4 from team_ai_settings where team_id = $1", [teamId])
      expect(rows.rows[0]?.key_last4).toBe("4321")
      expect(String(rows.rows[0]?.key_ciphertext)).toMatch(/^v1\./)
      expect(String(rows.rows[0]?.key_ciphertext)).not.toContain("sk-ant")
    } finally {
      await pool.end()
    }

    expect((await api(cookie, `/api/teams/${teamId}/secrets/SHOP_PASSWORD`, { method: "PUT", body: { value: "correct horse" } })).status).toBe(204)
    const started = await api(cookie, `/api/teams/${teamId}/auto-tests/author`, { method: "POST", body: { startUrl: `${site.url}/login`, goal: "Sign in with the test account" } })
    expect(started.status).toBe(202)
    const jobId = (started.body as { id: string }).id

    let job: { status: string; events: Array<{ event: { _tag: string; line?: string; error?: string } }>; result?: Record<string, unknown> } = started.body as never
    for (let i = 0; i < 200 && job.status === "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      job = (await api(cookie, `/api/ai-jobs/${jobId}`)).body as never
    }
    expect(job.status).toBe("finished")
    expect(job.result).toMatchObject({ outcome: "ready", replay: { status: "passed" } })
    const passed = job.events.filter((e) => e.event._tag === "LinePassed").map((e) => e.event.line)
    expect(passed).toHaveLength(5)
    // The wrong button failed in the real browser, with the runner's explanation.
    expect(job.events.find((e) => e.event._tag === "LineFailed")?.event.error).toContain('"Log in"')
    // The model never saw the secret's value.
    expect(JSON.stringify(fake.requests)).not.toContain("correct horse")

    // Another team can't watch it.
    const stranger = await signUpWithTeam("ai-stranger")
    expect((await api(stranger.cookie, `/api/ai-jobs/${jobId}`)).status).toBe(403)
    expect((await api(stranger.cookie, `/api/teams/${teamId}/ai`)).status).toBe(403)

    expect((await api(cookie, `/api/teams/${teamId}/ai`, { method: "DELETE" })).status).toBe(204)
    expect((await api(cookie, `/api/teams/${teamId}/ai`)).body).not.toHaveProperty("settings")
  })

  it("suggests a fix for a failed run: re-runs it to the failure, and replays the edit", async () => {
    const { cookie, teamId } = await signUpWithTeam("ai-fix")
    expect((await api(cookie, `/api/teams/${teamId}/ai`, { method: "PUT", body: { provider: "anthropic", model: "claude-opus-5-5", apiKey: "sk-ant-fix-0000" } })).status).toBe(200)
    const created = await api(cookie, `/api/teams/${teamId}/monitors`, {
      method: "POST",
      body: { kind: "auto_test", name: "Sign in", script: staleScript(), intervalMinutes: 5, autoTestSettings: { browser: "chromium", device: "desktop" } },
    })
    const monitorId = (created.body as { id: string }).id
    const check = await api(cookie, `/api/monitors/${monitorId}/check`, { method: "POST" })
    expect(check.body).toMatchObject({ success: false })

    const started = await api(cookie, `/api/monitors/${monitorId}/fix`, { method: "POST", body: {} })
    expect(started.status).toBe(202)
    const jobId = (started.body as { id: string }).id
    let job: { status: string; repair?: Record<string, unknown>; baseScript?: string } = started.body as never
    for (let i = 0; i < 200 && job.status === "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      job = (await api(cookie, `/api/ai-jobs/${jobId}`)).body as never
    }
    expect(job).toMatchObject({
      status: "finished",
      baseScript: staleScript(),
      repair: { verdict: "fix", script: staleScript().replace('"Log in"', '"Sign in"'), replay: { status: "passed" } },
    })
    // The model was briefed with the real failure from the stored run, after the lines before it ran.
    const brief = JSON.stringify(fake.requests.at(-1)?.messages[0])
    expect(brief).toContain('It failed at line 5: Click the button \\"Log in\\"')
    expect(brief).toContain("✓ Type")
  })

  it("triages an auto test that fails twice before alerting, then applies and undoes the fix", async () => {
    const { cookie, teamId } = await signUpWithTeam("ai-triage")
    expect((await api(cookie, `/api/teams/${teamId}/ai`, { method: "PUT", body: { provider: "anthropic", model: "claude-opus-5-5", apiKey: "sk-ant-triage-0000" } })).status).toBe(200)
    const created = await api(cookie, `/api/teams/${teamId}/monitors`, {
      method: "POST",
      body: { kind: "auto_test", name: "Sign in", script: staleScript(), intervalMinutes: 5, autoTestSettings: { browser: "chromium", device: "desktop" } },
    })
    const monitorId = (created.body as { id: string }).id
    // Alerts go to one on-call address only (not the team's Default group).
    const onCall = (await api(cookie, `/api/teams/${teamId}/delivery-groups`, { method: "POST", body: { name: "On-call", emails: ["oncall@example.com"], addToNewMonitors: false } })).body as { id: string }
    expect((await api(cookie, `/api/monitors/${monitorId}/delivery-groups`, { method: "PUT", body: { groupIds: [onCall.id] } })).body).toEqual({ groupIds: [onCall.id] })

    // First failure: no alert yet. Second: triage runs, then the down alert goes out.
    await api(cookie, `/api/monitors/${monitorId}/check`, { method: "POST" })
    expect((await api(cookie, `/api/monitors/${monitorId}/triage`)).body).toBeNull()
    await api(cookie, `/api/monitors/${monitorId}/check`, { method: "POST" })
    const triage = (await api(cookie, `/api/monitors/${monitorId}/triage`)).body as { id: string; verdict: string; applied: string; proposedScript: string }
    expect(triage).toMatchObject({ verdict: "fix", applied: "no", proposedScript: staleScript().replace('"Log in"', '"Sign in"') })
    const history = (await api(cookie, `/api/monitors/${monitorId}/alerts/history`)).body as Array<{ kind: string; status: string }>
    expect(history).toEqual([expect.objectContaining({ kind: "down", status: "sent", recipient: "oncall@example.com" })])

    // Apply with one click: a new version by the AI, approved by this user. Then Undo.
    const applied = await api(cookie, `/api/monitors/${monitorId}/triage/${triage.id}/apply`, { method: "POST" })
    expect(applied.body).toMatchObject({ script: triage.proposedScript })
    const versions = (await api(cookie, `/api/monitors/${monitorId}/script-versions`)).body as Array<{ version: number; author: { kind: string } }>
    expect(versions.map((v) => [v.version, v.author.kind])).toEqual([[2, "ai"], [1, "user"]])
    expect((await api(cookie, `/api/monitors/${monitorId}/check`, { method: "POST" })).body).toMatchObject({ success: true })
    const undone = await api(cookie, `/api/monitors/${monitorId}/script-versions/undo`, { method: "POST" })
    expect(undone.body).toMatchObject({ script: staleScript() })
  })
})
