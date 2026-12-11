import { randomBytes } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Pool } from "pg"
import { startTestServer, type TestServer } from "../../src/adapters/http/server.ts"
import { poolConfig } from "../../src/adapters/persistence/drizzle/Db.ts"
import { startFixtureSite, type FixtureSite } from "../browser/fixtureSite.ts"
import { loadTestEnv, requireTestEnv } from "./env.ts"

// Auto tests end to end over HTTP: real API, Postgres, Chromium and the
// fixture shop. Private addresses are allowed because the shop is on 127.0.0.1.

loadTestEnv()

let server: TestServer
let site: FixtureSite
const runId = Date.now().toString(36)

beforeAll(async () => {
  site = await startFixtureSite()
  server = await startTestServer({
    autoTests: { allowPrivateNetwork: true, maxConcurrentRuns: 2 },
    secretsEncryptionKey: randomBytes(32).toString("base64"),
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
  return { status: res.status, body: text === "" ? undefined : JSON.parse(text), res }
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

const loginScript = (password: string) => `# Sign in
Go to ${site.url}/login
Type "me@example.com" into "Email"
Type "${password}" into "Password"
Click the button "Sign in"
Expect to see "Welcome back"`

describe("auto tests over HTTP", { timeout: 60_000 }, () => {
  it("reports what this server's runner offers", async () => {
    const { cookie } = await signUpWithTeam("jm-options")
    const options = await api(cookie, "/api/auto-tests/options")
    expect(options.status).toBe(200)
    expect(options.body).toMatchObject({ enabled: true, browsers: expect.arrayContaining(["chromium"]), maxConcurrentRuns: 2, secrets: true })
  })

  it("creates an auto test, runs it with a team secret, and serves the step results", async () => {
    const { cookie, teamId } = await signUpWithTeam("jm-run")
    expect((await api(cookie, `/api/teams/${teamId}/secrets/SHOP_PASSWORD`, { method: "PUT", body: { value: "correct horse" } })).status).toBe(204)

    const created = await api(cookie, `/api/teams/${teamId}/monitors`, {
      method: "POST",
      body: { kind: "auto_test", name: "Sign in", script: loginScript("{{secret.SHOP_PASSWORD}}"), intervalMinutes: 5, autoTestSettings: { browser: "chromium", device: "desktop" } },
    })
    expect(created.status).toBe(201)
    expect(created.body).toMatchObject({ kind: "auto_test", url: `${site.url}/login`, autoTestSettings: { browser: "chromium", device: "desktop" } })

    const check = await api(cookie, `/api/monitors/${created.body.id}/check`, { method: "POST" })
    expect(check.status).toBe(200)
    expect(check.body).toMatchObject({ success: true })

    const detail = await api(cookie, `/api/checks/${check.body.id}/auto-test`)
    expect(detail.status).toBe(200)
    expect(detail.body.result.status).toBe("passed")
    expect(detail.body.result.steps[0].title).toBe("Sign in")
    expect(detail.body.result.steps[0].actions.map((a: { status: string }) => a.status)).toEqual(["passed", "passed", "passed", "passed", "passed"])
    expect(JSON.stringify(detail.body)).not.toContain("correct horse")

    const monitor = await api(cookie, `/api/monitors/${created.body.id}`)
    expect(monitor.body.lastStatus).toBe("up")
  })

  it("records a failing auto test with its summary, failure screenshot and down status", async () => {
    const { cookie, teamId } = await signUpWithTeam("jm-fail")
    const created = await api(cookie, `/api/teams/${teamId}/monitors`, {
      method: "POST",
      body: { kind: "auto_test", name: "Wrong password", script: loginScript("not-it"), intervalMinutes: 5, timeoutMs: 3000 },
    })
    const check = await api(cookie, `/api/monitors/${created.body.id}/check`, { method: "POST" })
    expect(check.body).toMatchObject({ success: false, errorTag: "AutoTestFailed" })
    expect(check.body.errorMessage).toMatch(/^Failed at line 6 after [\d.]+s: couldn't see "Welcome back" on the page\.$/)

    const detail = await api(cookie, `/api/checks/${check.body.id}/auto-test`)
    expect(detail.body.result.screenshots).toEqual([{ name: "failure", line: 6, url: `/api/checks/${check.body.id}/screenshots/0` }])
    const png = await fetch(`${server.baseUrl}${detail.body.result.screenshots[0].url}`, { headers: { cookie } })
    expect(png.status).toBe(200)
    expect(png.headers.get("content-type")).toBe("image/png")
    expect((await png.arrayBuffer()).byteLength).toBeGreaterThan(1000)

    const history = await api(cookie, `/api/monitors/${created.body.id}/checks`)
    expect(history.body.map((c: { success: boolean }) => c.success)).toEqual([false])
  })

  it("rejects a script that doesn't parse, with every line-numbered issue", async () => {
    const { cookie, teamId } = await signUpWithTeam("jm-invalid")
    const created = await api(cookie, `/api/teams/${teamId}/monitors`, {
      method: "POST",
      body: { kind: "auto_test", name: "Broken", script: `Go to ${site.url}\nClik "Sign in"\nWait 99 seconds`, intervalMinutes: 5 },
    })
    expect(created.status).toBe(400)
    expect(created.body).toMatchObject({ tag: "ValidationError", field: "script", message: 'Line 2: unknown action "Clik". Did you mean "Click"?' })
    expect(created.body.issues.map((i: { line: number }) => i.line)).toEqual([2, 3])
  })

  it("keeps step results and screenshots to the monitor's team", async () => {
    const owner = await signUpWithTeam("jm-owner")
    const stranger = await signUpWithTeam("jm-stranger")
    const created = await api(owner.cookie, `/api/teams/${owner.teamId}/monitors`, {
      method: "POST",
      body: { kind: "auto_test", name: "Home", script: `Go to ${site.url}\nExpect to see "Ferrit Shop"`, intervalMinutes: 5 },
    })
    const check = await api(owner.cookie, `/api/monitors/${created.body.id}/check`, { method: "POST" })
    expect((await api(stranger.cookie, `/api/checks/${check.body.id}/auto-test`)).status).toBe(403)
    expect((await api(stranger.cookie, `/api/teams/${owner.teamId}/secrets`)).status).toBe(403)
  })

  it("lists secret names only, and stores values encrypted", async () => {
    const { cookie, teamId } = await signUpWithTeam("jm-secrets")
    await api(cookie, `/api/teams/${teamId}/secrets/API_TOKEN`, { method: "PUT", body: { value: "tok-plaintext-123" } })
    const listed = await api(cookie, `/api/teams/${teamId}/secrets`)
    expect(listed.body.map((s: { name: string }) => s.name)).toEqual(["API_TOKEN"])
    expect(JSON.stringify(listed.body)).not.toContain("tok-plaintext-123")

    const pool = new Pool(poolConfig(requireTestEnv("DATABASE_URL")))
    try {
      const rows = await pool.query("select ciphertext from team_secrets where team_id = $1", [teamId])
      expect(rows.rows[0].ciphertext).toMatch(/^v1\./)
      expect(rows.rows[0].ciphertext).not.toContain("tok-plaintext-123")
    } finally {
      await pool.end()
    }

    expect((await api(cookie, `/api/teams/${teamId}/secrets/bad name`, { method: "PUT", body: { value: "x" } })).status).toBe(400)
    expect((await api(cookie, `/api/teams/${teamId}/secrets/API_TOKEN`, { method: "DELETE" })).status).toBe(204)
    expect((await api(cookie, `/api/teams/${teamId}/secrets`)).body).toEqual([])
  })

  it("starts due auto tests in the background on a tick", { timeout: 120_000 }, async () => {
    const { cookie, teamId } = await signUpWithTeam("jm-tick")
    const created = await api(cookie, `/api/teams/${teamId}/monitors`, {
      method: "POST",
      body: { kind: "auto_test", name: "Tick", script: `Go to ${site.url}\nExpect to see "Ferrit Shop"`, intervalMinutes: 5 },
    })
    // Make it due now, then tick.
    const pool = new Pool(poolConfig(requireTestEnv("DATABASE_URL")))
    try {
      await pool.query("update monitors set next_check_at = $1 where id = $2", [new Date(Date.now() - 60_000).toISOString(), created.body.id])
    } finally {
      await pool.end()
    }
    const tick = await server.tick()
    expect(tick.autoTestsStarted).toBeGreaterThanOrEqual(1)
    // The tick queues every due auto test in the (shared) test database; this
    // one runs when a worker reaches it, so allow for others ahead of it.
    let history: Array<{ success: boolean }> = []
    for (let i = 0; i < 450 && history.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      history = (await api(cookie, `/api/monitors/${created.body.id}/checks`)).body
    }
    expect(history.map((c) => c.success)).toEqual([true])
  })
})
