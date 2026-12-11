import { describe, expect, it, vi } from "vitest"
import {
  ApiError,
  claimDemoRun,
  createMonitor,
  fetchChecks,
  fetchMonitors,
  fetchTeams,
  mergeCheckSamples,
  runDemoTest,
  toMonitorViewItem,
} from "./client.ts"

const demoReply = {
  token: "claim-1",
  name: "Find a running shoe",
  expiresAt: "2026-12-11T12:45:00.000Z",
  result: {
    status: "passed",
    durationMs: 1200,
    summary: "Passed in 1.2s",
    steps: [{ line: 1, status: "passed", actions: [{ line: 2, description: 'Click "Search"', status: "passed" }] }],
  },
}

const ok = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
const created = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 201, headers: { "content-type": "application/json" } })
const err = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

describe("toMonitorViewItem", () => {
  it("maps paused monitors to paused regardless of lastStatus", () => {
    expect(
      toMonitorViewItem({ id: "m1", teamId: "t1", name: "Shop", url: "https://a.example.com", paused: true, lastStatus: "up" }),
    ).toEqual({ id: "m1", teamId: "t1", kind: "http", name: "Shop", url: "https://a.example.com", status: "paused" })
  })

  it("maps lastStatus up/down, defaults to pending", () => {
    expect(
      toMonitorViewItem({ id: "m1", teamId: "t1", name: "A", url: "https://a.example.com", paused: false, lastStatus: "up" }).status,
    ).toBe("up")
    expect(
      toMonitorViewItem({ id: "m1", teamId: "t1", name: "A", url: "https://a.example.com", paused: false, lastStatus: "down" }).status,
    ).toBe("down")
    expect(
      toMonitorViewItem({ id: "m1", teamId: "t1", name: "A", url: "https://a.example.com", paused: false }).status,
    ).toBe("pending")
  })
})

describe("fetchTeams", () => {
  it("GETs /api/teams with cookies and returns id+name", async () => {
    const fetcher = vi.fn(async () => ok([{ id: "t1", name: "Alpha", ownerId: "u1" }]))
    const teams = await fetchTeams(fetcher as unknown as typeof fetch)
    expect(fetcher).toHaveBeenCalledWith("/api/teams", expect.objectContaining({ credentials: "include" }))
    expect(teams).toEqual([{ id: "t1", name: "Alpha" }])
  })

  it("throws an actionable ApiError when the server returns HTML (API not running)", async () => {
    const html = new Response("<!doctype html><html></html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    })
    const fetcher = vi.fn(async () => html)
    const error = await fetchTeams(fetcher as unknown as typeof fetch).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(200)
    expect((error as ApiError).message).toContain("API")
  })

  it("throws ApiError 401 when unauthenticated", async () => {
    const fetcher = vi.fn(async () => err(401, { tag: "NotAuthenticated", message: "Not authenticated" }))
    const error = await fetchTeams(fetcher as unknown as typeof fetch).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(401)
  })

  it("throws ApiError with network message when fetch rejects", async () => {
    const fetcher = vi.fn(async () => {
      throw new TypeError("fetch failed")
    })
    const error = await fetchTeams(fetcher as unknown as typeof fetch).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).message).toContain("Network")
  })
})

describe("fetchMonitors", () => {
  it("GETs team monitors and maps status", async () => {
    const fetcher = vi.fn(async () =>
      ok([{ id: "m1", teamId: "t1", name: "Shop", url: "https://shop.example.com", paused: false, lastStatus: "up" }]),
    )
    const monitors = await fetchMonitors("t1", fetcher as unknown as typeof fetch)
    expect(fetcher).toHaveBeenCalledWith("/api/teams/t1/monitors", expect.objectContaining({ credentials: "include" }))
    expect(monitors).toEqual([{ id: "m1", teamId: "t1", kind: "http", name: "Shop", url: "https://shop.example.com", status: "up" }])
  })

  it("encodes teamId in the URL", async () => {
    const fetcher = vi.fn(async () => ok([]))
    await fetchMonitors("t a/b", fetcher as unknown as typeof fetch)
    expect(fetcher).toHaveBeenCalledWith("/api/teams/t%20a%2Fb/monitors", expect.anything())
  })

  it("throws ApiError 403 when forbidden", async () => {
    const fetcher = vi.fn(async () => err(403, { tag: "NotAuthorized", message: "Not authorized" }))
    const error = await fetchMonitors("t1", fetcher as unknown as typeof fetch).catch((e: unknown) => e)
    expect((error as ApiError).status).toBe(403)
  })
})

describe("createMonitor", () => {
  it("POSTs JSON and returns the mapped monitor", async () => {
    const fetcher = vi.fn(async () =>
      created({ id: "m1", teamId: "t1", name: "Shop", url: "https://shop.example.com", paused: false }),
    )
    const monitor = await createMonitor(
      "t1",
      { name: "Shop", url: "https://shop.example.com", intervalMinutes: 5 },
      fetcher as unknown as typeof fetch,
    )
    expect(fetcher).toHaveBeenCalledWith(
      "/api/teams/t1/monitors",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    )
    const [url, init] = (fetcher.mock.calls[0] ?? []) as unknown as [string, RequestInit]
    expect(url).toBe("/api/teams/t1/monitors")
    expect(JSON.parse(String(init.body))).toMatchObject({ name: "Shop", url: "https://shop.example.com", intervalMinutes: 5 })
    expect(monitor.status).toBe("pending")
  })

  it("surfaces validation field on 400", async () => {
    const fetcher = vi.fn(async () => err(400, { tag: "ValidationError", field: "url", message: "URL must be an absolute http(s) URL" }))
    const error = await createMonitor(
      "t1",
      { name: "Shop", url: "nope", intervalMinutes: 5 },
      fetcher as unknown as typeof fetch,
    ).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(400)
    expect((error as ApiError).field).toBe("url")
  })
})

describe("runDemoTest", () => {
  it("POSTs the script with cookies and returns the verdict and claim token", async () => {
    const fetcher = vi.fn(async () => created(demoReply))
    const reply = await runDemoTest('Go to https://demo.test\nClick "Search"', fetcher as unknown as typeof fetch)
    expect(fetcher).toHaveBeenCalledWith(
      "/api/demo/runs",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    )
    const [, init] = (fetcher.mock.calls[0] ?? []) as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({ script: 'Go to https://demo.test\nClick "Search"' })
    expect(reply.token).toBe("claim-1")
    expect(reply.result.status).toBe("passed")
    expect(reply.result.steps[0]?.actions[0]?.description).toBe('Click "Search"')
  })

  it("refuses a reply that isn't a well-formed run", async () => {
    const missingToken = vi.fn(async () => created({ ...demoReply, token: undefined }))
    const error = await runDemoTest("x", missingToken as unknown as typeof fetch).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).message).toContain("unexpected demo reply")

    const badResult = vi.fn(async () => created({ ...demoReply, result: { status: "maybe" } }))
    const error2 = await runDemoTest("x", badResult as unknown as typeof fetch).catch((e: unknown) => e)
    expect(error2).toBeInstanceOf(ApiError)
    expect((error2 as ApiError).message).toContain("unexpected demo result")
  })

  it("surfaces the server's reason when it can't run the test", async () => {
    const fetcher = vi.fn(async () =>
      err(400, { tag: "ValidationError", field: "kind", message: "This server can't run demo auto tests: no browser runner is configured." }),
    )
    const error = await runDemoTest("x", fetcher as unknown as typeof fetch).catch((e: unknown) => e)
    expect((error as ApiError).status).toBe(400)
    expect((error as ApiError).message).toContain("no browser runner is configured")
  })
})

describe("claimDemoRun", () => {
  it("POSTs the token with cookies and returns the monitor it became", async () => {
    const fetcher = vi.fn(async () =>
      created({ id: "m1", teamId: "t1", kind: "auto_test", name: "Find a running shoe", url: "https://demo.test", paused: false }),
    )
    const monitor = await claimDemoRun("claim-1", fetcher as unknown as typeof fetch)
    expect(fetcher).toHaveBeenCalledWith(
      "/api/demo/claim",
      expect.objectContaining({ method: "POST", credentials: "include" }),
    )
    const [, init] = (fetcher.mock.calls[0] ?? []) as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({ token: "claim-1" })
    expect(monitor.kind).toBe("auto_test")
    expect(monitor.id).toBe("m1")
  })

  it("surfaces an expired or spent claim as an error", async () => {
    const fetcher = vi.fn(async () => err(410, { tag: "GuestRunNotClaimable", reason: "expired", message: "This run has expired. Run the test again to keep it." }))
    const error = await claimDemoRun("claim-1", fetcher as unknown as typeof fetch).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(410)
    expect((error as ApiError).message).toContain("expired")
    expect((error as ApiError).reason).toBe("expired")
  })
})

describe("fetchChecks", () => {
  it("GETs monitor checks with limit and maps samples", async () => {
    const fetcher = vi.fn(async () =>
      ok([
        { id: "c1", monitorId: "m1", checkedAt: "2026-09-12T22:01:00.000Z", success: true, latencyMs: 120 },
        { id: "c2", monitorId: "m1", checkedAt: "2026-09-12T22:02:00.000Z", success: false, latencyMs: 300 },
      ]),
    )
    const samples = await fetchChecks("m1", 50, fetcher as unknown as typeof fetch)
    expect(fetcher).toHaveBeenCalledWith(
      "/api/monitors/m1/checks?limit=50",
      expect.objectContaining({ credentials: "include" }),
    )
    expect(samples).toEqual([
      { success: true, latencyMs: 120, checkedAt: "2026-09-12T22:01:00.000Z" },
      { success: false, latencyMs: 300, checkedAt: "2026-09-12T22:02:00.000Z" },
    ])
  })

  it("throws ApiError 404 for unknown monitors", async () => {
    const fetcher = vi.fn(async () => err(404, { tag: "NotFound", message: "Not found" }))
    const error = await fetchChecks("missing", 50, fetcher as unknown as typeof fetch).catch((e: unknown) => e)
    expect((error as ApiError).status).toBe(404)
  })
})

describe("mergeCheckSamples", () => {
  it("merges team samples newest-first and caps at 50", () => {
    const mk = (at: string) => ({ success: true, latencyMs: 10, checkedAt: at })
    const lists = [
      [mk("2026-09-12T22:01:00.000Z"), mk("2026-09-12T22:03:00.000Z")],
      [mk("2026-09-12T22:02:00.000Z")],
    ]
    const merged = mergeCheckSamples(lists)
    expect(merged.map((s) => s.checkedAt)).toEqual([
      "2026-09-12T22:03:00.000Z",
      "2026-09-12T22:02:00.000Z",
      "2026-09-12T22:01:00.000Z",
    ])
    const big = mergeCheckSamples([Array.from({ length: 60 }, (_, i) => mk(`2026-09-12T22:${String(i).padStart(2, "0")}:00.000Z`))])
    expect(big).toHaveLength(50)
  })
})
