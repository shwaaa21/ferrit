import { randomBytes } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Pool } from "pg"
import { artifactOptionsFromEnv, startTestServer, type TestServer } from "../../src/adapters/http/server.ts"
import { startWorker, type WorkerHandle } from "../../src/adapters/worker/startWorker.ts"
import { poolConfig } from "../../src/adapters/persistence/drizzle/Db.ts"
import { startFixtureSite, type FixtureSite } from "../browser/fixtureSite.ts"
import { loadTestEnv, requireTestEnv } from "./env.ts"

// The API and a separate browser worker (J5): the API only queues auto tests;
// the worker, sharing the database and the secrets key, runs them.

loadTestEnv()

let server: TestServer
let worker: WorkerHandle
let site: FixtureSite
const key = randomBytes(32).toString("base64")
const runId = Date.now().toString(36)

beforeAll(async () => {
  site = await startFixtureSite()
  server = await startTestServer({ autoTests: { allowPrivateNetwork: true, worker: "external" }, secretsEncryptionKey: key })
  const artifacts = artifactOptionsFromEnv(process.env)
  worker = await startWorker({
    databaseUrl: requireTestEnv("DATABASE_URL"),
    autoTests: { allowPrivateNetwork: true, maxConcurrentRuns: 2 },
    secretsEncryptionKey: key,
    ...(artifacts === undefined ? {} : { artifacts }),
    healthPort: 0,
  })
})

afterAll(async () => {
  await worker.close(5_000)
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

describe("browser worker process", { timeout: 60_000 }, () => {
  it("answers health checks while it's polling", async () => {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    const res = await fetch(`http://127.0.0.1:${worker.healthPort}/healthz`)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, stopping: false, memory: { pressure: expect.any(String) } })
  })

  it("runs Run now and scheduled auto tests that the API queued, with the team's secrets", async () => {
    const signUp = await fetch(`${server.baseUrl}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "worker", email: `worker-${runId}@example.com`, password: "password123" }),
    })
    const cookie = `better-auth.session_token=${/better-auth\.session_token=([^;]+)/.exec(signUp.headers.get("set-cookie") ?? "")?.[1]}`
    const teamId = ((await api(cookie, "/api/teams")).body as Array<{ id: string }>)[0]?.id as string
    await api(cookie, `/api/teams/${teamId}/secrets/SHOP_PASSWORD`, { method: "PUT", body: { value: "correct horse" } })
    const created = await api(cookie, `/api/teams/${teamId}/monitors`, {
      method: "POST",
      body: {
        kind: "auto_test",
        name: "Sign in",
        script: `Go to ${site.url}/login\nType "me@example.com" into "Email"\nType "{{secret.SHOP_PASSWORD}}" into "Password"\nClick the button "Sign in"\nExpect to see "Welcome back"`,
        intervalMinutes: 5,
        autoTestSettings: { browser: "chromium", device: "desktop" },
      },
    })
    const monitorId = (created.body as { id: string }).id

    const check = await api(cookie, `/api/monitors/${monitorId}/check`, { method: "POST" })
    expect(check.body).toMatchObject({ success: true })

    // It was the worker, not the API, that ran it.
    const pool = new Pool(poolConfig(requireTestEnv("DATABASE_URL")))
    try {
      const jobs = await pool.query("select status, priority, attempts, check_id from browser_jobs where monitor_id = $1", [monitorId])
      expect(jobs.rows).toEqual([{ status: "done", priority: 10, attempts: 1, check_id: (check.body as { id: string }).id }])
    } finally {
      await pool.end()
    }

    // A failed run keeps its screenshot and a video, both served from the artefact store.
    const broken = await api(cookie, `/api/teams/${teamId}/monitors`, {
      method: "POST",
      body: { kind: "auto_test", name: "Broken", script: `Go to ${site.url}/login\nClick the button "Log in"`, intervalMinutes: 5, autoTestSettings: { browser: "chromium", device: "desktop" } },
    })
    const failed = await api(cookie, `/api/monitors/${(broken.body as { id: string }).id}/check`, { method: "POST" })
    expect(failed.body).toMatchObject({ success: false })
    const failedId = (failed.body as { id: string }).id
    const details = (await api(cookie, `/api/checks/${failedId}/auto-test`)).body as { result: { videoUrl?: string; screenshots: Array<{ url: string }> } }
    expect(details.result.videoUrl).toBe(`/api/checks/${failedId}/video`)
    const fetchBytes = async (path: string) => {
      const res = await fetch(`${server.baseUrl}${path}`, { headers: { cookie } })
      return { status: res.status, type: res.headers.get("content-type"), bytes: new Uint8Array(await res.arrayBuffer()) }
    }
    const video = await fetchBytes(details.result.videoUrl ?? "")
    expect(video).toMatchObject({ status: 200, type: "video/webm" })
    expect([...video.bytes.slice(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3])
    const shot = await fetchBytes(details.result.screenshots[0]?.url ?? "")
    expect(shot).toMatchObject({ status: 200, type: "image/png" })
  })
})
