import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { Effect, Layer, ManagedRuntime, Schema } from "effect"
import { Team } from "../../domain/Team.ts"
import { CheckResult } from "../../domain/CheckResult.ts"
import { toSafeJSON } from "../../domain/Monitor.ts"
import { NotAuthenticated } from "../../domain/errors.ts"
import { TeamService, TeamServiceLive } from "../../application/TeamService.ts"
import { MonitorService } from "../../application/MonitorService.ts"
import { PolicyService } from "../../application/PolicyService.ts"
import { CheckerService } from "../../application/CheckerService.ts"
import { CheckRepository } from "../../application/CheckRepository.ts"
import { HttpChecker } from "../../application/HttpChecker.ts"
import { Clock } from "../../application/Clock.ts"
import { IdGenerator } from "../../application/IdGenerator.ts"
import { Db } from "../persistence/drizzle/Db.ts"
import { DrizzleTeamRepositoryLayer } from "../persistence/drizzle/DrizzleTeamRepository.ts"
import { DrizzleTeamMemberRepositoryLayer } from "../persistence/drizzle/DrizzleTeamMemberRepository.ts"
import { DrizzleMonitorRepositoryLayer } from "../persistence/drizzle/DrizzleMonitorRepository.ts"
import { DrizzleCheckRepositoryLayer } from "../persistence/drizzle/DrizzleCheckRepository.ts"
import { createAuth, type FerritAuth } from "../auth/betterAuth.ts"
import { toHttpError } from "./errorMap.ts"

export interface TestServer {
  readonly baseUrl: string
  readonly close: () => Promise<void>
  /** Runs one scheduler tick (due monitors). Used by dev ticker wiring. */
  readonly tick: () => Promise<{ checked: number }>
}

const requireEnv = (name: string): string => {
  const value = process.env[name]
  if (value === undefined || value.length === 0) {
    throw new Error(`startTestServer requires ${name}`)
  }
  return value
}

const InfraLive = (databaseUrl: string) =>
  Layer.mergeAll(Db.layerConnectionString(databaseUrl), Clock.layerLive, IdGenerator.layerUuid)

const ReposLive = Layer.mergeAll(
  DrizzleTeamRepositoryLayer,
  DrizzleTeamMemberRepositoryLayer,
  DrizzleMonitorRepositoryLayer,
  DrizzleCheckRepositoryLayer,
)

const ServicesLive = (databaseUrl: string) => {
  const infra = InfraLive(databaseUrl)
  const repos = ReposLive.pipe(Layer.provideMerge(infra))
  const deps = Layer.mergeAll(repos, Clock.layerLive, IdGenerator.layerUuid, HttpChecker.layerLive)
  const withPolicy = PolicyService.layer.pipe(Layer.provideMerge(deps))
  return Layer.mergeAll(TeamServiceLive, MonitorService.layer, CheckerService.layer).pipe(
    Layer.provideMerge(Layer.mergeAll(withPolicy, deps)),
  )
}

const readBodyBytes = (req: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Array<Buffer> = []
    req.on("data", (chunk: Buffer) => {
      chunks.push(chunk)
    })
    req.on("end", () => resolve(Buffer.concat(chunks)))
    req.on("error", reject)
  })

const toWebRequest = async (req: IncomingMessage, baseUrl: string): Promise<Request> => {
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const v of value) {
        headers.append(key, v)
      }
    } else if (value !== undefined) {
      headers.set(key, value)
    }
  }
  const method = (req.method ?? "GET").toUpperCase()
  const raw = method === "GET" || method === "HEAD" ? undefined : await readBodyBytes(req)
  const body = raw === undefined || raw.byteLength === 0
    ? undefined
    : raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer
  const init: RequestInit = body === undefined ? { method, headers } : { method, headers, body }
  return new Request(`${baseUrl}${req.url ?? "/"}`, init)
}

const sendWebResponse = async (res: ServerResponse, response: Response): Promise<void> => {
  const headers: Record<string, string | Array<string>> = {}
  response.headers.forEach((value, key) => {
    headers[key] = value
  })
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : []
  if (cookies.length > 0) {
    headers["set-cookie"] = cookies
  }
  res.writeHead(response.status, headers)
  const bytes = new Uint8Array(await response.arrayBuffer())
  res.end(Buffer.from(bytes))
}

const send = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { "content-type": "application/json" })
  res.end(body === undefined ? "" : JSON.stringify(body))
}

const readJsonBody = (req: IncomingMessage): Promise<Record<string, unknown> | undefined> =>
  readBodyBytes(req).then((raw) => {
    const text = raw.toString("utf8")
    if (text.length === 0) {
      return undefined
    }
    try {
      return JSON.parse(text) as Record<string, unknown>
    } catch {
      return { __invalidJson: true }
    }
  })

export interface StartServerOptions {
  /** Port to listen on. Use 0 for an ephemeral test port. */
  readonly port: number
  readonly databaseUrl: string
  readonly secret: string
  /**
   * Public origin the browser uses (BetterAuth links/cookies). Defaults to
   * the API's own base URL, which is correct when UI and API share an origin.
   * In `npm run dev` the UI is on Vite (e.g. http://localhost:5173) with
   * `/api` proxied here, so pass the Vite origin explicitly.
   */
  readonly baseURL?: string | undefined
}

export const startServer = async (options: StartServerOptions): Promise<TestServer> => {
  const { port, databaseUrl, secret } = options
  const services = ServicesLive(databaseUrl)
  const runtime = ManagedRuntime.make(services)
  const dbForAuth = await runtime.runPromise(Db)

  const nodeServer: Server = createServer(() => {})
  await new Promise<void>((resolve) => {
    nodeServer.listen(port, "127.0.0.1", () => resolve())
  })
  const address = nodeServer.address()
  const actualPort = typeof address === "object" && address !== null ? address.port : port
  const baseUrl = `http://127.0.0.1:${actualPort}`

  const auth: FerritAuth = createAuth(dbForAuth, { secret, baseURL: options.baseURL ?? baseUrl })

  const requireUser = Effect.fn("http.requireUser")(function*(req: IncomingMessage) {
    const cookie = req.headers["cookie"]
    if (typeof cookie !== "string" || cookie.length === 0) {
      return yield* new NotAuthenticated({ message: "Not authenticated" })
    }
    const headers = new Headers()
    headers.set("cookie", cookie)
    const session = yield* Effect.promise(() => auth.api.getSession({ headers }))
    if (session === null) {
      return yield* new NotAuthenticated({ message: "Not authenticated" })
    }
    return { userId: session.user.id }
  })

  const respond = Effect.fn("http.respond")(function*(req: IncomingMessage) {
    const teams = yield* TeamService
    const monitors = yield* MonitorService
    const checker = yield* CheckerService
    const checks = yield* CheckRepository

    const url = new URL(req.url ?? "/", "http://localhost")
    const method = (req.method ?? "GET").toUpperCase()

    if (url.pathname.startsWith("/api/auth/")) {
      const webRequest = yield* Effect.promise(() => toWebRequest(req, baseUrl))
      const webResponse = yield* Effect.promise(() => auth.handler(webRequest))
      return { status: "passthrough" as const, webResponse }
    }

    // Public: load balancers and container health checks call it with no session.
    if (method === "GET" && url.pathname === "/api/health") {
      return { status: 200, payload: { ok: true } }
    }

    const me = yield* requireUser(req)
    const body = yield* Effect.promise(() => readJsonBody(req))

    if (typeof body === "object" && body !== null && "__invalidJson" in body) {
      return { status: 400, payload: { tag: "ValidationError", message: "Invalid JSON body" } }
    }

    if (method === "GET" && url.pathname === "/api/teams") {
      const list = yield* teams.listForUser(me.userId)
      return { status: 200, payload: list.map((team) => Schema.encodeSync(Team)(team)) }
    }

    const teamMonitors = /^\/api\/teams\/([^/]+)\/monitors$/.exec(url.pathname)
    if (teamMonitors !== null) {
      const teamId = teamMonitors[1] as string
      if (method === "GET") {
        const list = yield* monitors.list(teamId, me.userId)
        return { status: 200, payload: list.map(toSafeJSON) }
      }
      if (method === "POST") {
        const created = yield* monitors.create(
          {
            teamId,
            name: String(body?.["name"] ?? ""),
            url: String(body?.["url"] ?? ""),
            intervalMinutes: Number(body?.["intervalMinutes"] ?? Number.NaN),
            ...(body?.["timeoutMs"] !== undefined ? { timeoutMs: Number(body["timeoutMs"]) } : {}),
            ...(typeof body?.["expectedStatus"] === "string" ? { expectedStatus: body["expectedStatus"] } : {}),
            ...(typeof body?.["headers"] === "object" && body?.["headers"] !== null
              ? { headers: body["headers"] as Record<string, string> }
              : {}),
            ...(typeof body?.["paused"] === "boolean" ? { paused: body["paused"] } : {}),
          },
          me.userId,
        )
        return { status: 201, payload: toSafeJSON(created) }
      }
    }

    const monitorById = /^\/api\/monitors\/([^/]+)$/.exec(url.pathname)
    const monitorChecks = /^\/api\/monitors\/([^/]+)\/checks$/.exec(url.pathname)
    const monitorCheckNow = /^\/api\/monitors\/([^/]+)\/check$/.exec(url.pathname)
    if (monitorChecks !== null && method === "GET") {
      const id = monitorChecks[1] as string
      // Read-gate through the monitor so team membership is enforced.
      yield* monitors.getById(id, me.userId)
      const rawLimit = Number(url.searchParams.get("limit") ?? "20")
      const limit = Number.isNaN(rawLimit) ? 20 : Math.min(50, Math.max(1, Math.floor(rawLimit)))
      const history = yield* checks.listRecent(id, limit)
      return { status: 200, payload: history.map((result) => Schema.encodeSync(CheckResult)(result)) }
    }
    if (monitorCheckNow !== null && method === "POST") {
      const id = monitorCheckNow[1] as string
      // Read-gate through the monitor so team membership is enforced.
      yield* monitors.getById(id, me.userId)
      const result = yield* checker.checkOne(id)
      return { status: 200, payload: Schema.encodeSync(CheckResult)(result) }
    }
    if (monitorById !== null) {
      const id = monitorById[1] as string
      if (method === "GET") {
        const found = yield* monitors.getById(id, me.userId)
        return { status: 200, payload: toSafeJSON(found) }
      }
      if (method === "PATCH") {
        const updated = yield* monitors.update(
          id,
          {
            ...(typeof body?.["name"] === "string" ? { name: body["name"] } : {}),
            ...(typeof body?.["url"] === "string" ? { url: body["url"] } : {}),
            ...(body?.["intervalMinutes"] !== undefined ? { intervalMinutes: Number(body["intervalMinutes"]) } : {}),
            ...(body?.["timeoutMs"] !== undefined ? { timeoutMs: Number(body["timeoutMs"]) } : {}),
            ...(typeof body?.["expectedStatus"] === "string" ? { expectedStatus: body["expectedStatus"] } : {}),
            ...(typeof body?.["headers"] === "object" && body?.["headers"] !== null
              ? { headers: body["headers"] as Record<string, string> }
              : {}),
            ...(typeof body?.["paused"] === "boolean" ? { paused: body["paused"] } : {}),
          },
          me.userId,
        )
        return { status: 200, payload: toSafeJSON(updated) }
      }
      if (method === "DELETE") {
        yield* monitors.remove(id, me.userId)
        return { status: 204, payload: undefined }
      }
    }

    return { status: 404, payload: { tag: "NotFound", message: "Not found" } }
  })

  nodeServer.removeAllListeners("request")
  nodeServer.on("request", (req: IncomingMessage, res: ServerResponse) => {
    runtime.runPromise(
      respond(req).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            if (
              typeof error === "object" && error !== null && "_tag" in error &&
              (error as { _tag: unknown })._tag === "RepositoryError"
            ) {
              console.error("RepositoryError", error)
            }
            const mapped = toHttpError(error)
            return { status: mapped.status, payload: mapped.body }
          })
        ),
      ),
    ).then(
      (result) => {
        if (result.status === "passthrough") {
          sendWebResponse(res, result.webResponse).catch(() => {
            send(res, 500, { tag: "InternalError", message: "Internal error" })
          })
        } else {
          send(res, result.status, result.payload)
        }
      },
      (cause) => {
        console.error("Unhandled request failure", cause)
        send(res, 500, { tag: "InternalError", message: "Internal error" })
      },
    )
  })

  return {
    baseUrl,
    tick: () => runtime.runPromise(Effect.flatMap(CheckerService, (checker) => checker.tick())),
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        nodeServer.close((error) => (error ? reject(error) : resolve()))
      })
      await runtime.dispose()
    },
  }
}

export const startTestServer = async (): Promise<TestServer> =>
  startServer({
    port: 0,
    databaseUrl: requireEnv("DATABASE_URL"),
    secret: requireEnv("BETTER_AUTH_SECRET"),
  })
