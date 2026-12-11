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

interface GroupJson {
  readonly id: string
  readonly name: string
  readonly emails: ReadonlyArray<string>
  readonly addToNewMonitors: boolean
  readonly monitorIds: ReadonlyArray<string>
}

/** Signs up and returns the session cookie, email and personal team id. */
const signUp = async (local: string) => {
  const email = `${local}-${runId}@example.com`
  const res = await fetch(`${server.baseUrl}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: local, email, password: "password123" }),
  })
  expect(res.status).toBe(200)
  const token = /better-auth\.session_token=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1]
  expect(token).toBeDefined()
  const cookie = `better-auth.session_token=${token}`
  const teams = (await (await fetch(`${server.baseUrl}/api/teams`, { headers: { cookie } })).json()) as Array<{ id: string }>
  const teamId = teams[0]?.id
  expect(teamId).toBeDefined()
  return { cookie, email, teamId: teamId as string }
}

const call = async (cookie: string, method: string, path: string, body?: unknown) => {
  const res = await fetch(`${server.baseUrl}${path}`, {
    method,
    headers: { cookie, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await res.text()
  return { status: res.status, json: text === "" ? undefined : JSON.parse(text) as unknown }
}

const createMonitor = async (cookie: string, teamId: string, name: string) => {
  const res = await call(cookie, "POST", `/api/teams/${teamId}/monitors`, {
    kind: "http",
    name,
    url: "https://example.com",
    intervalMinutes: 5,
  })
  expect(res.status).toBe(201)
  return (res.json as { id: string }).id
}

describe("delivery groups over HTTP", () => {
  it("gives a new team a Default group with its owner, which new monitors alert", async () => {
    const owner = await signUp("dg-default")
    const groups = await call(owner.cookie, "GET", `/api/teams/${owner.teamId}/delivery-groups`)
    expect(groups.status).toBe(200)
    const [defaults] = groups.json as Array<GroupJson>
    expect(defaults?.name).toBe("Default")
    expect(defaults?.emails).toEqual([owner.email.toLowerCase()])
    expect(defaults?.addToNewMonitors).toBe(true)

    const monitorId = await createMonitor(owner.cookie, owner.teamId, "Shop")
    const used = await call(owner.cookie, "GET", `/api/monitors/${monitorId}/delivery-groups`)
    expect(used.status).toBe(200)
    expect((used.json as { groupIds: Array<string> }).groupIds).toEqual([defaults?.id])
  })

  it("creates, edits and deletes a group, and links it from either side", async () => {
    const owner = await signUp("dg-crud")
    const shop = await createMonitor(owner.cookie, owner.teamId, "Shop")
    const blog = await createMonitor(owner.cookie, owner.teamId, "Blog")

    const created = await call(owner.cookie, "POST", `/api/teams/${owner.teamId}/delivery-groups`, {
      name: "On-call",
      emails: ["Ops@Example.com", "dev@example.com"],
      addToNewMonitors: false,
    })
    expect(created.status).toBe(201)
    const group = created.json as GroupJson
    expect(group.emails).toEqual(["ops@example.com", "dev@example.com"])

    // From the group's side: these monitors use it.
    expect((await call(owner.cookie, "PUT", `/api/delivery-groups/${group.id}/monitors`, { monitorIds: [shop, blog] })).status).toBe(200)
    // From the monitor's side: Blog now uses only On-call.
    const blogGroups = await call(owner.cookie, "PUT", `/api/monitors/${blog}/delivery-groups`, { groupIds: [group.id] })
    expect((blogGroups.json as { groupIds: Array<string> }).groupIds).toEqual([group.id])

    const edited = await call(owner.cookie, "PATCH", `/api/delivery-groups/${group.id}`, { name: "Night shift", emails: ["night@example.com"] })
    expect(edited.status).toBe(200)
    expect((edited.json as GroupJson).name).toBe("Night shift")

    const listed = (await call(owner.cookie, "GET", `/api/teams/${owner.teamId}/delivery-groups`)).json as Array<GroupJson>
    const night = listed.find((g) => g.id === group.id)
    expect(night?.emails).toEqual(["night@example.com"])
    expect([...(night?.monitorIds ?? [])].sort()).toEqual([shop, blog].sort())

    expect((await call(owner.cookie, "DELETE", `/api/delivery-groups/${group.id}`)).status).toBe(204)
    const after = (await call(owner.cookie, "GET", `/api/monitors/${blog}/delivery-groups`)).json as { groupIds: Array<string> }
    expect(after.groupIds).toEqual([])
  })

  it("rejects a duplicate name and a bad address with the field to fix", async () => {
    const owner = await signUp("dg-invalid")
    const duplicate = await call(owner.cookie, "POST", `/api/teams/${owner.teamId}/delivery-groups`, { name: "default", emails: [], addToNewMonitors: false })
    expect(duplicate.status).toBe(409)
    const bad = await call(owner.cookie, "POST", `/api/teams/${owner.teamId}/delivery-groups`, { name: "Ops", emails: ["nope"], addToNewMonitors: false })
    expect(bad.status).toBe(400)
    expect((bad.json as { field?: string }).field).toBe("emails")
  })

  it("keeps one team's groups and monitors away from another team", async () => {
    const owner = await signUp("dg-owner")
    const stranger = await signUp("dg-stranger")
    const [defaults] = (await call(owner.cookie, "GET", `/api/teams/${owner.teamId}/delivery-groups`)).json as Array<GroupJson>
    expect((await call(stranger.cookie, "GET", `/api/teams/${owner.teamId}/delivery-groups`)).status).toBe(403)
    expect((await call(stranger.cookie, "PATCH", `/api/delivery-groups/${defaults?.id}`, { name: "Mine" })).status).toBe(403)
    const strangerMonitor = await createMonitor(stranger.cookie, stranger.teamId, "Theirs")
    const linked = await call(stranger.cookie, "PUT", `/api/monitors/${strangerMonitor}/delivery-groups`, { groupIds: [defaults?.id] })
    expect(linked.status).toBe(400)
  })
})
