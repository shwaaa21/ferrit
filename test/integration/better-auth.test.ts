import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { startTestServer } from "../../src/adapters/http/server.ts"
import type { TestServer } from "../../src/adapters/http/server.ts"
import { loadTestEnv } from "./env.ts"

loadTestEnv()

let server: TestServer
const runId = Date.now().toString(36)

beforeAll(async () => {
  server = await startTestServer()
})

afterAll(async () => {
  await server.close()
})

interface Session {
  readonly cookie: string
}

interface SignUp {
  readonly res: Response
  readonly session: Session | null
  readonly name: string
  readonly email: string
}

const sessionCookie = (res: Response): string | null => {
  const setCookie = res.headers.get("set-cookie")
  if (setCookie === null) {
    return null
  }
  const match = /better-auth\.session_token=([^;]+)/.exec(setCookie)
  return match?.[1] === undefined || match[1].length === 0 ? null : `better-auth.session_token=${match[1]}`
}

const signUp = async (local: string, password = "password123"): Promise<SignUp> => {
  const email = `${local}-${runId}@example.com`
  const res = await fetch(`${server.baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: local, email, password }),
  })
  const cookie = sessionCookie(res)
  return { res, session: cookie === null ? null : { cookie }, name: local, email }
}

const authHeaders = (session: Session): Record<string, string> => ({ cookie: session.cookie })

const requireSession = (signup: SignUp): Session => {
  expect(signup.session).not.toBeNull()
  return signup.session as Session
}

describe("Health", () => {
  it("answers without a session", async () => {
    const res = await fetch(`${server.baseUrl}/api/health`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })
})

describe("BetterAuth cookie sessions", () => {
  it("signs up, sets a session cookie, and bootstraps a personal team", async () => {
    const signup = await signUp("ba-a")
    expect(signup.res.status).toBe(200)
    const session = requireSession(signup)

    const teams = await fetch(`${server.baseUrl}/api/teams`, { headers: authHeaders(session) })
    expect(teams.status).toBe(200)
    const body = (await teams.json()) as Array<{ name: string }>
    expect(body.map((t) => t.name)).toContain(`${signup.name}'s team`)
  })

  it("rejects duplicate email and keeps sign-in failures generic", async () => {
    const first = await signUp("ba-b")
    expect(first.res.status).toBe(200)
    const duplicate = await signUp("ba-b")
    expect([400, 409, 422]).toContain(duplicate.res.status)

    const wrong = await fetch(`${server.baseUrl}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: first.email, password: "wrong-password" }),
    })
    expect(wrong.status).toBe(401)
    expect((await wrong.text()).toLowerCase()).not.toContain("exist")
  })

  it("signs in with a cookie and signs out clearing the session", async () => {
    const signup = await signUp("ba-c")
    expect(signup.res.status).toBe(200)
    const inRes = await fetch(`${server.baseUrl}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: signup.email, password: "password123" }),
    })
    expect(inRes.status).toBe(200)
    const cookie = sessionCookie(inRes)
    expect(cookie).not.toBeNull()

    const out = await fetch(`${server.baseUrl}/api/auth/sign-out`, {
      method: "POST",
      headers: { cookie: cookie as string, "content-type": "application/json" },
      body: "{}",
    })
    expect([200, 302]).toContain(out.status)

    const guarded = await fetch(`${server.baseUrl}/api/teams`, { headers: { cookie: cookie as string } })
    expect(guarded.status).toBe(401)
  })

  it("guards monitor routes with 401 when no session cookie is present", async () => {
    const res = await fetch(`${server.baseUrl}/api/teams/t-missing/monitors`)
    expect(res.status).toBe(401)
  })

  it("creates and lists monitors with cookie auth and redacts sensitive headers", async () => {
    const signup = await signUp("ba-d")
    const headers = authHeaders(requireSession(signup))
    const teams = (await (await fetch(`${server.baseUrl}/api/teams`, { headers })).json()) as Array<{ id: string }>
    const teamId = (teams[0] as { id: string }).id

    const created = await fetch(`${server.baseUrl}/api/teams/${teamId}/monitors`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        name: "Shop",
        url: "https://shop.example.com",
        intervalMinutes: 5,
        headers: { Authorization: "Bearer x" },
      }),
    })
    expect(created.status).toBe(201)
    expect(((await created.json()) as { headers: Record<string, string> }).headers).toEqual({
      Authorization: "[REDACTED]",
    })

    const listed = await fetch(`${server.baseUrl}/api/teams/${teamId}/monitors`, { headers })
    expect(listed.status).toBe(200)
    expect(((await listed.json()) as Array<unknown>)).toHaveLength(1)
  })

  it("keeps other teams' monitors invisible across cookie sessions", async () => {
    const a = await signUp("ba-e")
    const b = await signUp("ba-f")
    const teamsA = (await (
      await fetch(`${server.baseUrl}/api/teams`, { headers: authHeaders(requireSession(a)) })
    ).json()) as Array<{ id: string }>
    const teamA = (teamsA[0] as { id: string }).id

    const created = await fetch(`${server.baseUrl}/api/teams/${teamA}/monitors`, {
      method: "POST",
      headers: { ...authHeaders(requireSession(a)), "content-type": "application/json" },
      body: JSON.stringify({ name: "Private", url: "https://private.example.com", intervalMinutes: 5 }),
    })
    const createdBody = (await created.json()) as { id: string }

    const cross = await fetch(`${server.baseUrl}/api/monitors/${createdBody.id}`, {
      headers: authHeaders(requireSession(b)),
    })
    expect([403, 404]).toContain(cross.status)
  })
})

describe("Monitor check routes", () => {
  const createMonitor = async (headers: Record<string, string>, teamId: string, url: string): Promise<string> => {
    const res = await fetch(`${server.baseUrl}/api/teams/${teamId}/monitors`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ name: "Checked", url, intervalMinutes: 5 }),
    })
    expect(res.status).toBe(201)
    return ((await res.json()) as { id: string }).id
  }

  it("returns an empty check history for a fresh monitor", async () => {
    const signup = await signUp("ba-checks")
    const headers = authHeaders(requireSession(signup))
    const teams = (await (await fetch(`${server.baseUrl}/api/teams`, { headers })).json()) as Array<{ id: string }>
    const monitorId = await createMonitor(headers, (teams[0] as { id: string }).id, "https://fresh.example.com")

    const res = await fetch(`${server.baseUrl}/api/monitors/${monitorId}/checks`, { headers })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([])
  })

  it("checks a monitor on demand and persists the result newest-first", async () => {
    const signup = await signUp("ba-checknow")
    const headers = authHeaders(requireSession(signup))
    const teams = (await (await fetch(`${server.baseUrl}/api/teams`, { headers })).json()) as Array<{ id: string }>
    const monitorId = await createMonitor(headers, (teams[0] as { id: string }).id, "https://example.com")

    const first = await fetch(`${server.baseUrl}/api/monitors/${monitorId}/check`, { method: "POST", headers })
    expect(first.status).toBe(200)
    const firstBody = (await first.json()) as { monitorId: string; checkedAt: string; success: boolean }
    expect(firstBody.monitorId).toBe(monitorId)
    expect(typeof firstBody.checkedAt).toBe("string")

    const second = await fetch(`${server.baseUrl}/api/monitors/${monitorId}/check`, { method: "POST", headers })
    expect(second.status).toBe(200)

    const history = await fetch(`${server.baseUrl}/api/monitors/${monitorId}/checks`, { headers })
    expect(history.status).toBe(200)
    const items = (await history.json()) as Array<{ id: string; checkedAt: string }>
    expect(items).toHaveLength(2)
    expect(new Date(items[0]?.checkedAt as string).getTime()).toBeGreaterThanOrEqual(
      new Date(items[1]?.checkedAt as string).getTime(),
    )

    const limited = await fetch(`${server.baseUrl}/api/monitors/${monitorId}/checks?limit=1`, { headers })
    expect(limited.status).toBe(200)
    expect((await limited.json()) as Array<unknown>).toHaveLength(1)
  })

  it("rejects on-demand checks against SSRF-blocked hosts with 400", async () => {
    const signup = await signUp("ba-checkssrf")
    const headers = authHeaders(requireSession(signup))
    const teams = (await (await fetch(`${server.baseUrl}/api/teams`, { headers })).json()) as Array<{ id: string }>
    const monitorId = await createMonitor(headers, (teams[0] as { id: string }).id, "http://localhost:9")

    const res = await fetch(`${server.baseUrl}/api/monitors/${monitorId}/check`, { method: "POST", headers })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { tag: string }).tag).toBe("ValidationError")
  })

  it("guards check routes with 401 and hides other teams' history", async () => {
    const a = await signUp("ba-checka")
    const b = await signUp("ba-checkb")
    const headersA = authHeaders(requireSession(a))
    const teamsA = (await (await fetch(`${server.baseUrl}/api/teams`, { headers: headersA })).json()) as Array<
      { id: string }
    >
    const monitorId = await createMonitor(headersA, (teamsA[0] as { id: string }).id, "https://guarded.example.com")

    const anon = await fetch(`${server.baseUrl}/api/monitors/${monitorId}/checks`)
    expect(anon.status).toBe(401)
    const anonCheck = await fetch(`${server.baseUrl}/api/monitors/${monitorId}/check`, { method: "POST" })
    expect(anonCheck.status).toBe(401)

    const cross = await fetch(`${server.baseUrl}/api/monitors/${monitorId}/checks`, {
      headers: authHeaders(requireSession(b)),
    })
    expect([403, 404]).toContain(cross.status)

    const missing = await fetch(`${server.baseUrl}/api/monitors/does-not-exist/checks`, { headers: headersA })
    expect(missing.status).toBe(404)
  })
})
