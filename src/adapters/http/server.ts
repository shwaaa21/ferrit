import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { hostname } from "node:os"
import { BrowserWorker } from "../../application/jobs/BrowserWorker.ts"
import { RetentionService } from "../../application/jobs/RetentionService.ts"
import { NodeResourceMonitor } from "../system/NodeResourceMonitor.ts"
import { DrizzleBrowserJobQueueLayer } from "../persistence/drizzle/DrizzleBrowserJobQueue.ts"
import { DiskArtifactStore } from "../artifacts/DiskArtifactStore.ts"
import { S3ArtifactStore, type S3ArtifactStoreConfig } from "../artifacts/S3ArtifactStore.ts"
import { DateTime, Effect, Layer, ManagedRuntime, Option, Redacted, Schema } from "effect"
import { Team } from "../../domain/Team.ts"
import { CheckResult } from "../../domain/CheckResult.ts"
import { toSafeJSON } from "../../domain/Monitor.ts"
import { NotAuthenticated, GuestRunNotClaimable } from "../../domain/errors.ts"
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
import { DrizzleAutoTestRunRepositoryLayer } from "../persistence/drizzle/DrizzleAutoTestRunRepository.ts"
import { DrizzleSecretStore } from "../persistence/drizzle/DrizzleSecretStore.ts"
import { PlaywrightBrowserRunner } from "../browser/PlaywrightBrowserRunner.ts"
import { BrowserRunner, DEVICES, type BrowserName } from "../../application/autotest/BrowserRunner.ts"
import { AutoTestRunRepository } from "../../application/autotest/AutoTestRunRepository.ts"
import { TeamSecretsService } from "../../application/secrets/TeamSecretsService.ts"
import { ModelProviders, type ProviderAdapter } from "../../application/ai/ModelProviders.ts"
import type { ProviderId } from "../../domain/ai/ModelChoice.ts"
import { TeamAiService } from "../../application/ai/TeamAiService.ts"
import { AiJobService } from "../../application/ai/AiJobService.ts"
import { anthropicAdapter } from "../ai/AnthropicLanguageModel.ts"
import { DrizzleAiSettingsStore } from "../persistence/drizzle/DrizzleAiSettingsStore.ts"
import { DrizzleAlertChannelRepositoryLayer, DrizzleAlertNotificationRepositoryLayer } from "../persistence/drizzle/DrizzleAlertRepositories.ts"
import { DrizzleScriptVersionRepositoryLayer, DrizzleTriageRepositoryLayer } from "../persistence/drizzle/DrizzleScriptHistory.ts"
import { DrizzleGuestRunRepositoryLayer } from "../persistence/drizzle/DrizzleGuestRunRepository.ts"
import { DemoRunService } from "../../application/demo/DemoRunService.ts"
import { demoCookieHeader, readDemoVisitor } from "./demoCookie.ts"
import { clientAddress } from "./clientAddress.ts"
import { DemoBrowserRunner } from "../../application/demo/DemoBrowserRunner.ts"
import { RateLimiter } from "../../application/RateLimiter.ts"
import { AlertService } from "../../application/AlertService.ts"
import { EmailService } from "../../application/EmailService.ts"
import { AutoTestTriage } from "../../application/ai/AutoTestTriage.ts"
import { ScriptHistoryService } from "../../application/autotest/ScriptHistoryService.ts"
import { RecorderService } from "../../application/autotest/RecorderService.ts"
import type { RecorderInput } from "../../application/autotest/BrowserRunner.ts"
import { BROWSERS } from "../../domain/autotest/AutoTestSettings.ts"
import { createAuth, type FerritAuth } from "../auth/betterAuth.ts"
import { toHttpError } from "./errorMap.ts"

export interface TestServer {
  readonly baseUrl: string
  readonly close: () => Promise<void>
  /** Runs one scheduler tick (due monitors). Used by dev ticker wiring. */
  readonly tick: () => Promise<{ checked: number; autoTestsStarted: number }>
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
  DrizzleAlertChannelRepositoryLayer,
  DrizzleAlertNotificationRepositoryLayer,
  DrizzleScriptVersionRepositoryLayer,
  DrizzleTriageRepositoryLayer,
  DrizzleGuestRunRepositoryLayer,
)

export interface AutoTestServerOptions {
  /** Engines to offer. Default: chromium. */
  readonly browsers?: ReadonlyArray<BrowserName>
  /** AutoTests run at once on this server. Default 1. */
  readonly maxConcurrentRuns?: number
  /** Let auto tests reach private and loopback addresses (local development only). Default false. */
  readonly allowPrivateNetwork?: boolean
  /**
   * Where queued auto test runs happen: `embedded`, a worker inside this
   * server (one process, as in development), or `external`, separate
   * `pnpm worker` processes. Default embedded.
   */
  readonly worker?: "embedded" | "external"
  /** Runs one team may have going at once, across all workers. Default 2. */
  readonly perTeam?: number
  /** The worker's memory limit when it isn't in a limited container. Default: the machine's memory. */
  readonly memoryLimitMb?: number
  /** Runs a browser process serves before it's replaced. Default 200. */
  readonly maxRunsPerBrowser?: number
  /** The most one job may take before it's stopped. Default 10 minutes. */
  readonly jobTimeoutMs?: number
  /** The /demo playground's guest runs, which use a browser runner of their own. */
  readonly demo?: DemoServerOptions
}

export interface DemoServerOptions {
  /** Guest runs at once, on the demo's own runner (its own browser, its own slots). Default 1. */
  readonly maxConcurrentRuns?: number
  /** Runs one client address may start in an hour. Default 10. */
  readonly runsPerClientPerHour?: number
}

/** A name for this process's worker in the queue: host, process and a random suffix. */
const workerName = (): string => `${hostname()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`

/**
 * Every service the API and the workers use. With a browser runner and an
 * embedded worker, the worker's poll loop starts with the layer.
 */
type ServiceOptions = Pick<StartServerOptions, "autoTests" | "secretsEncryptionKey" | "aiProviders" | "artifacts">

/** Where screenshots and videos go: S3, a directory, or (none) inline in Postgres. */
export type ArtifactOptions = { readonly kind: "disk"; readonly directory: string } | ({ readonly kind: "s3" } & S3ArtifactStoreConfig)

const artifactLayer = (options: ArtifactOptions | undefined) =>
  options === undefined ? [] : [options.kind === "disk" ? DiskArtifactStore.layer(options.directory) : S3ArtifactStore.layer(options)]

export const ServicesLive = (databaseUrl: string, options: ServiceOptions) => {
  const autoTests = options.autoTests === false ? undefined : (options.autoTests ?? {})
  const core = CoreServicesLive(databaseUrl, options)
  return autoTests === undefined || autoTests.worker === "external" ? core : withWorker(core, autoTests)
}

/** Adds a browser worker to the services, its poll loop starting with the layer. */
export const withWorker = <A, E, R>(services: Layer.Layer<A, E, R>, autoTests: AutoTestServerOptions) => {
  const worker = BrowserWorker.layer({
    workerId: workerName(),
    maxConcurrent: autoTests.maxConcurrentRuns ?? 1,
    ...(autoTests.perTeam === undefined ? {} : { perTeam: autoTests.perTeam }),
    ...(autoTests.jobTimeoutMs === undefined ? {} : { jobTimeoutMs: autoTests.jobTimeoutMs }),
  }).pipe(Layer.provide(NodeResourceMonitor.layer(autoTests.memoryLimitMb === undefined ? {} : { limitMb: autoTests.memoryLimitMb })))
  const polling = Layer.effectDiscard(Effect.gen(function*() {
    yield* Effect.forkScoped((yield* BrowserWorker).run)
    // Retention, hourly: old checks, artefacts and finished jobs.
    const retention = yield* RetentionService
    yield* Effect.forkScoped(Effect.forever(Effect.sleep("1 hour").pipe(
      Effect.andThen(retention.purge),
      Effect.tap((counts) => Effect.logInfo(`retention purged checks=${counts.checks} artifacts=${counts.artifacts} jobs=${counts.jobs} guestRuns=${counts.guestRuns}`)),
      Effect.catch((error) => Effect.logWarning(`retention failed: ${error.operation}`)),
    )))
  }))
  return polling.pipe(Layer.provideMerge(Layer.mergeAll(worker, RetentionService.layer)), Layer.provideMerge(services))
}

/** Every service, without a worker. */
export const CoreServicesLive = (databaseUrl: string, options: ServiceOptions) => {
  const infra = InfraLive(databaseUrl)
  const repos = Layer.mergeAll(
    ReposLive,
    DrizzleAutoTestRunRepositoryLayer,
    DrizzleBrowserJobQueueLayer,
    ...(options.secretsEncryptionKey === undefined
      ? []
      : [DrizzleSecretStore.layer(Redacted.make(options.secretsEncryptionKey)), DrizzleAiSettingsStore.layer(Redacted.make(options.secretsEncryptionKey))]),
  ).pipe(Layer.provideMerge(Layer.mergeAll(infra, ...artifactLayer(options.artifacts))))
  const autoTests = options.autoTests === false ? undefined : (options.autoTests ?? {})
  const runner = autoTests === undefined
    ? []
    : [PlaywrightBrowserRunner.layer({
      ...(autoTests.browsers !== undefined ? { browsers: autoTests.browsers } : {}),
      ...(autoTests.maxConcurrentRuns !== undefined ? { maxConcurrentRuns: autoTests.maxConcurrentRuns } : {}),
      ...(autoTests.maxRunsPerBrowser !== undefined ? { maxRunsPerBrowser: autoTests.maxRunsPerBrowser } : {}),
    })]
  // The playground's own runner: a separate instance (its own browser process
  // and slots), so guest runs never hold a slot saved monitors need. Browsers
  // start on the first guest run, so an unused playground costs nothing.
  const demoRunner = autoTests === undefined
    ? []
    : [DemoBrowserRunner.fromRunner(PlaywrightBrowserRunner.layer({
      browsers: ["chromium"],
      maxConcurrentRuns: autoTests.demo?.maxConcurrentRuns ?? 1,
      ...(autoTests.maxRunsPerBrowser !== undefined ? { maxRunsPerBrowser: autoTests.maxRunsPerBrowser } : {}),
    }))]
  // AI providers this server can talk to (ADR-020). Add an adapter here to offer another.
  const providers = ModelProviders.layer(options.aiProviders ?? { anthropic: anthropicAdapter() })
  // Alert emails go to the log until a provider (SES) is wired in (M6).
  const deps = Layer.mergeAll(
    repos,
    Clock.layerLive,
    IdGenerator.layerUuid,
    HttpChecker.layerLive,
    providers,
    EmailService.layerConsole,
    RateLimiter.layerInMemory.pipe(Layer.provide(Clock.layerLive)),
    ...runner,
    ...demoRunner,
  )
  const allowPrivateNetwork = autoTests?.allowPrivateNetwork === true
  // Each layer below sees the ones before it: policy → monitors and AI →
  // triage → alerts (which ask triage) → the checker (which alerts).
  const core = Layer.mergeAll(TeamServiceLive, MonitorService.layer).pipe(Layer.provideMerge(PolicyService.layer.pipe(Layer.provideMerge(deps))))
  // The /demo playground runs on real browsers (its own runner); no runner means it politely says so.
  const demo = DemoRunService.layer({
    allowPrivateNetwork,
    ...(autoTests?.demo?.runsPerClientPerHour === undefined ? {} : { runsPerClientPerHour: autoTests.demo.runsPerClientPerHour }),
  }).pipe(Layer.provideMerge(core))
  const hasKey = options.secretsEncryptionKey !== undefined
  const ai = !hasKey
    ? demo
    : autoTests === undefined
    ? TeamAiService.layer.pipe(Layer.provideMerge(demo))
    : Layer.mergeAll(AiJobService.layerWithOptions({ allowPrivateNetwork }), AutoTestTriage.layerWithOptions({ allowPrivateNetwork })).pipe(
      Layer.provideMerge(TeamAiService.layer.pipe(Layer.provideMerge(demo))),
    )
  const alerts = AlertService.layer.pipe(Layer.provideMerge(ai))
  return Layer.mergeAll(
    CheckerService.layerWithOptions({ blockPrivateNetwork: !allowPrivateNetwork }),
    ScriptHistoryService.layer,
    ...(autoTests === undefined ? [] : [RecorderService.layerWithOptions({ allowPrivateNetwork })]),
    ...(hasKey ? [TeamSecretsService.layer] : []),
  ).pipe(Layer.provideMerge(alerts))
}

/** Reads the auto test and secrets settings from the environment (dev server and integration tests). */
/** An option from a positive whole-number variable, or nothing. */
const positiveInt = <A extends object>(env: Readonly<Record<string, string | undefined>>, name: string, make: (value: number) => A): A | {} => {
  const value = Number(env[name] ?? "")
  return Number.isInteger(value) && value > 0 ? make(value) : {}
}

/** Artefact storage from the environment: ARTIFACT_STORE=disk (ARTIFACTS_DIR, default .artifacts), s3 (S3_BUCKET, AWS_REGION, S3_PREFIX, S3_ENDPOINT) or none. */
export const artifactOptionsFromEnv = (env: Readonly<Record<string, string | undefined>>): ArtifactOptions | undefined => {
  const kind = (env["ARTIFACT_STORE"] ?? "disk").trim().toLowerCase()
  if (kind === "none") return undefined
  if (kind === "s3") {
    const bucket = env["S3_BUCKET"]
    if (bucket === undefined || bucket === "") throw new Error("ARTIFACT_STORE=s3 needs S3_BUCKET")
    return {
      kind: "s3",
      bucket,
      region: env["AWS_REGION"] ?? "eu-west-2",
      ...(env["S3_PREFIX"] === undefined ? {} : { prefix: env["S3_PREFIX"] }),
      ...(env["S3_ENDPOINT"] === undefined ? {} : { endpoint: env["S3_ENDPOINT"] }),
    }
  }
  return { kind: "disk", directory: env["ARTIFACTS_DIR"] ?? ".artifacts" }
}

export const autoTestOptionsFromEnv = (env: Readonly<Record<string, string | undefined>>): Pick<StartServerOptions, "autoTests" | "secretsEncryptionKey" | "artifacts" | "trustedProxyHops"> => {
  const enabled = !["0", "false", "no"].includes((env["AUTO_TESTS_ENABLED"] ?? "1").trim().toLowerCase())
  const browsers = (env["AUTO_TEST_BROWSERS"] ?? "chromium").split(",").map((b) => b.trim()).filter((b): b is BrowserName => (BROWSERS as ReadonlyArray<string>).includes(b))
  const max = Number(env["AUTO_TEST_MAX_CONCURRENT_RUNS"] ?? "1")
  const key = env["SECRETS_ENCRYPTION_KEY"]
  const artifacts = artifactOptionsFromEnv(env)
  return {
    ...(artifacts === undefined ? {} : { artifacts }),
    autoTests: enabled
      ? {
        browsers: browsers.length > 0 ? browsers : ["chromium"],
        maxConcurrentRuns: Number.isInteger(max) && max > 0 ? max : 1,
        worker: (env["AUTO_TEST_WORKER"] ?? "embedded").trim().toLowerCase() === "external" ? "external" : "embedded",
        ...positiveInt(env, "AUTO_TEST_PER_TEAM", (perTeam) => ({ perTeam })),
        ...positiveInt(env, "WORKER_MEMORY_LIMIT_MB", (memoryLimitMb) => ({ memoryLimitMb })),
        ...positiveInt(env, "WORKER_MAX_RUNS_PER_BROWSER", (maxRunsPerBrowser) => ({ maxRunsPerBrowser })),
        ...positiveInt(env, "WORKER_JOB_TIMEOUT_SECONDS", (seconds) => ({ jobTimeoutMs: seconds * 1000 })),
        allowPrivateNetwork: ["1", "true", "yes"].includes((env["AUTO_TESTS_ALLOW_PRIVATE_NETWORK"] ?? "0").trim().toLowerCase()),
        demo: {
          ...positiveInt(env, "DEMO_MAX_CONCURRENT_RUNS", (maxConcurrentRuns) => ({ maxConcurrentRuns })),
          ...positiveInt(env, "DEMO_RUNS_PER_IP_PER_HOUR", (runsPerClientPerHour) => ({ runsPerClientPerHour })),
        },
      }
      : false,
    ...positiveInt(env, "TRUSTED_PROXY_HOPS", (trustedProxyHops) => ({ trustedProxyHops })),
    ...(key !== undefined && key !== "" ? { secretsEncryptionKey: key } : {}),
  }
}

/** Monitor fields shared by create and update, read from a JSON body. */
const autoTestFields = (body: Record<string, unknown> | undefined) => ({
  ...(typeof body?.["script"] === "string" ? { script: body["script"] } : {}),
  ...(typeof body?.["autoTestSettings"] === "object" && body?.["autoTestSettings"] !== null
    ? { autoTestSettings: body["autoTestSettings"] as never }
    : {}),
})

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

const send = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string | Array<string>> = {}): void => {
  res.writeHead(status, { "content-type": "application/json", ...headers })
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

/** A recorder input from a JSON body, or undefined when it isn't one. */
const recorderInput = (body: Record<string, unknown> | undefined): RecorderInput | undefined => {
  switch (body?.["type"]) {
    case "click":
      return typeof body["x"] === "number" && typeof body["y"] === "number" ? { _tag: "Click", x: body["x"], y: body["y"] } : undefined
    case "type":
      return typeof body["text"] === "string" ? { _tag: "Type", text: body["text"] } : undefined
    case "press":
      return typeof body["key"] === "string" && /^[A-Za-z0-9+]{1,30}$/.test(body["key"]) ? { _tag: "Press", key: body["key"] } : undefined
    case "select":
      return typeof body["option"] === "string" ? { _tag: "Select", option: body["option"] } : undefined
    case "goto":
      return typeof body["url"] === "string" ? { _tag: "GoTo", url: body["url"] } : undefined
    default:
      return undefined
  }
}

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
  /** Browser auto tests: runner settings, or false to run without auto tests. Default: Chromium, one at a time. */
  readonly autoTests?: AutoTestServerOptions | false
  /** Base64 32-byte key for team secrets. Without it, the secrets API is off and {{secret.*}} values are missing. */
  readonly secretsEncryptionKey?: string
  /** Where run screenshots and videos are kept. Without it, screenshots stay in Postgres and videos are dropped. */
  readonly artifacts?: ArtifactOptions
  /**
   * Proxies of ours in front of this server (a load balancer, a CDN). The
   * client's address for rate limits is read that many entries back in
   * X-Forwarded-For. Default 0: the socket's address, and X-Forwarded-For
   * is ignored, since a client can send any value in it.
   */
  readonly trustedProxyHops?: number
  /** AI provider adapters to offer. Default: Anthropic. Tests pass scripted ones. */
  readonly aiProviders?: Partial<Record<ProviderId, ProviderAdapter>>
}

export const startServer = async (options: StartServerOptions): Promise<TestServer> => {
  const { port, databaseUrl, secret } = options
  const services = ServicesLive(databaseUrl, options)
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
  // Cookies we set ourselves are Secure whenever the public origin is HTTPS.
  const secureCookies = (options.baseURL ?? baseUrl).startsWith("https://")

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
    const autoTestRuns = yield* AutoTestRunRepository
    const runner = yield* Effect.serviceOption(BrowserRunner)
    const secrets = yield* Effect.serviceOption(TeamSecretsService)
    const teamAi = yield* Effect.serviceOption(TeamAiService)
    const aiJobs = yield* Effect.serviceOption(AiJobService)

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

    // --- demo playground (public) --------------------------------------------------
    // A visitor's script runs once on a real browser; the result is kept behind a
    // single-use claim token bound to this browser's `ferrit_demo` cookie.
    if (method === "POST" && url.pathname === "/api/demo/runs") {
      const demoBody = yield* Effect.promise(() => readJsonBody(req))
      if (typeof demoBody === "object" && demoBody !== null && "__invalidJson" in demoBody) {
        return { status: 400, payload: { tag: "ValidationError", message: "Invalid JSON body" } }
      }
      // A missing, blank or malformed cookie gets a fresh visitor id (and cookie).
      const visitor = readDemoVisitor(req.headers["cookie"])
      const visitorId = visitor ?? crypto.randomUUID()
      const demo = yield* DemoRunService
      const forwardedFor = req.headers["x-forwarded-for"]
      const clientKey = clientAddress({
        remoteAddress: req.socket.remoteAddress,
        forwardedFor: Array.isArray(forwardedFor) ? forwardedFor.join(",") : forwardedFor,
      }, options.trustedProxyHops ?? 0)
      const view = yield* demo.createRun({ script: String(demoBody?.["script"] ?? ""), visitorId, clientKey })
      return {
        status: 201,
        payload: {
          token: view.token,
          name: view.name,
          expiresAt: DateTime.formatIso(view.expiresAt),
          result: view.result,
        },
        ...(visitor === undefined ? { headers: { "set-cookie": demoCookieHeader(visitorId, { secure: secureCookies }) } } : {}),
      }
    }

    const me = yield* requireUser(req)
    const body = yield* Effect.promise(() => readJsonBody(req))

    if (typeof body === "object" && body !== null && "__invalidJson" in body) {
      return { status: 400, payload: { tag: "ValidationError", message: "Invalid JSON body" } }
    }

    // Keeping a guest run after sign-up. The cookie must match the one the run
    // was made with, and the run must still be unclaimed and unexpired.
    if (method === "POST" && url.pathname === "/api/demo/claim") {
      const visitorId = readDemoVisitor(req.headers["cookie"])
      if (visitorId === undefined) {
        return yield* new GuestRunNotClaimable({
          reason: "visitor",
          message: "This browser doesn't have the run. Run the test again here to keep it.",
        })
      }
      const demo = yield* DemoRunService
      const monitor = yield* demo.claim({
        token: String(body?.["token"] ?? ""),
        visitorId,
        userId: me.userId,
      })
      return { status: 201, payload: toSafeJSON(monitor) }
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
            ...(body?.["kind"] === "auto_test" || body?.["kind"] === "http" ? { kind: body["kind"] } : {}),
            name: String(body?.["name"] ?? ""),
            url: String(body?.["url"] ?? ""),
            ...autoTestFields(body),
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
            ...autoTestFields(body),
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

    // --- auto tests ---------------------------------------------------------------

    if (method === "GET" && url.pathname === "/api/auto-tests/options") {
      return {
        status: 200,
        payload: runner._tag === "Some"
          ? { enabled: true, browsers: runner.value.browsers, devices: DEVICES, maxConcurrentRuns: runner.value.maxConcurrentRuns, secrets: secrets._tag === "Some", ai: aiJobs._tag === "Some" }
          : { enabled: false, browsers: [], devices: DEVICES, maxConcurrentRuns: 0, secrets: secrets._tag === "Some", ai: false },
      }
    }

    const checkAutoTest = /^\/api\/checks\/([^/]+)\/auto-test$/.exec(url.pathname)
    if (checkAutoTest !== null && method === "GET") {
      const checkId = checkAutoTest[1] as string
      const stored = yield* autoTestRuns.findByCheckId(checkId)
      if (Option.isNone(stored)) return { status: 404, payload: { tag: "NotFound", message: "Not found" } }
      // Read-gate through the monitor so team membership is enforced.
      yield* monitors.getById(stored.value.monitorId, me.userId)
      const { result } = stored.value
      return {
        status: 200,
        payload: {
          checkId,
          monitorId: stored.value.monitorId,
          result: {
            ...result,
            screenshots: result.screenshots.map((shot, index) => ({ ...shot, url: `/api/checks/${checkId}/screenshots/${index}` })),
            ...(result.hasVideo === true ? { videoUrl: `/api/checks/${checkId}/video` } : {}),
          },
        },
      }
    }

    const checkVideo = /^\/api\/checks\/([^/]+)\/video$/.exec(url.pathname)
    if (checkVideo !== null && method === "GET") {
      const checkId = checkVideo[1] as string
      const stored = yield* autoTestRuns.findByCheckId(checkId)
      if (Option.isNone(stored)) return { status: 404, payload: { tag: "NotFound", message: "Not found" } }
      yield* monitors.getById(stored.value.monitorId, me.userId)
      const video = yield* autoTestRuns.video(checkId)
      if (Option.isNone(video)) return { status: 404, payload: { tag: "NotFound", message: "Not found" } }
      return { status: "binary", contentType: "video/webm", bytes: video.value }
    }

    const checkScreenshot = /^\/api\/checks\/([^/]+)\/screenshots\/(\d+)$/.exec(url.pathname)
    if (checkScreenshot !== null && method === "GET") {
      const checkId = checkScreenshot[1] as string
      const stored = yield* autoTestRuns.findByCheckId(checkId)
      if (Option.isNone(stored)) return { status: 404, payload: { tag: "NotFound", message: "Not found" } }
      yield* monitors.getById(stored.value.monitorId, me.userId)
      const png = yield* autoTestRuns.screenshot(checkId, Number(checkScreenshot[2]))
      if (Option.isNone(png)) return { status: 404, payload: { tag: "NotFound", message: "Not found" } }
      return { status: "binary", contentType: "image/png", bytes: png.value }
    }

    // --- team secrets (names only; values are write-only) ---------------------------

    const teamSecrets = /^\/api\/teams\/([^/]+)\/secrets(?:\/([^/]+))?$/.exec(url.pathname)
    if (teamSecrets !== null) {
      if (secrets._tag === "None") {
        return { status: 503, payload: { tag: "Unavailable", message: "Secrets need SECRETS_ENCRYPTION_KEY to be set on this server." } }
      }
      const teamId = teamSecrets[1] as string
      const name = teamSecrets[2] === undefined ? undefined : decodeURIComponent(teamSecrets[2])
      if (name === undefined && method === "GET") {
        const list = yield* secrets.value.list(teamId, me.userId)
        return { status: 200, payload: list.map((s) => ({ name: s.name, updatedAt: DateTime.formatIso(s.updatedAt), updatedByUserId: s.updatedByUserId })) }
      }
      if (name !== undefined && method === "PUT") {
        yield* secrets.value.set(teamId, name, Redacted.make(typeof body?.["value"] === "string" ? body["value"] : ""), me.userId)
        return { status: 204, payload: undefined }
      }
      if (name !== undefined && method === "DELETE") {
        yield* secrets.value.remove(teamId, name, me.userId)
        return { status: 204, payload: undefined }
      }
    }

    // --- alerts (M4) ------------------------------------------------------------------

    const alertsPath = /^\/api\/monitors\/([^/]+)\/alerts(\/history)?$/.exec(url.pathname)
    if (alertsPath !== null) {
      const id = alertsPath[1] as string
      const alerts = yield* AlertService
      if (alertsPath[2] === "/history" && method === "GET") {
        const history = yield* alerts.listHistory(id, me.userId, 20)
        return {
          status: 200,
          payload: history.map((n) => ({ id: n.id, kind: n.kind, recipient: n.recipient, status: n.status, sentAt: DateTime.formatIso(n.sentAt), ...(n.error === undefined ? {} : { error: n.error }) })),
        }
      }
      if (alertsPath[2] === undefined && (method === "GET" || method === "PUT")) {
        const channels = method === "GET"
          ? yield* alerts.listRecipients(id, me.userId)
          : yield* alerts.updateRecipients({ monitorId: id, emails: Array.isArray(body?.["emails"]) ? body["emails"].filter((e): e is string => typeof e === "string") : [] }, me.userId)
        return { status: 200, payload: { emails: channels.map((c) => c.email) } }
      }
    }

    // --- script history and AI triage (docs/auto-tests.md §6.4a) ----------------------

    const versionsPath = /^\/api\/monitors\/([^/]+)\/script-versions(\/undo)?$/.exec(url.pathname)
    if (versionsPath !== null) {
      const id = versionsPath[1] as string
      const history = yield* ScriptHistoryService
      if (versionsPath[2] === undefined && method === "GET") {
        const versions = yield* history.versions(id, me.userId)
        return {
          status: 200,
          payload: versions.map((v) => ({ version: v.version, script: v.script, createdAt: DateTime.formatIso(v.createdAt), author: v.author, ...(v.note === undefined ? {} : { note: v.note }) })),
        }
      }
      if (versionsPath[2] === "/undo" && method === "POST") {
        return { status: 200, payload: toSafeJSON(yield* history.undo(id, me.userId)) }
      }
    }

    const triagePath = /^\/api\/monitors\/([^/]+)\/triage(?:\/([^/]+)\/apply)?$/.exec(url.pathname)
    if (triagePath !== null) {
      const triage = yield* Effect.serviceOption(AutoTestTriage)
      if (triage._tag === "None") return { status: 503, payload: { tag: "Unavailable", message: "AI triage needs auto tests and SECRETS_ENCRYPTION_KEY on this server." } }
      const id = triagePath[1] as string
      if (triagePath[2] === undefined && method === "GET") {
        const latest = yield* triage.value.latest(id, me.userId)
        return { status: 200, payload: Option.isNone(latest) ? null : { ...latest.value, createdAt: DateTime.formatIso(latest.value.createdAt) } }
      }
      if (triagePath[2] !== undefined && method === "POST") {
        return { status: 200, payload: toSafeJSON(yield* triage.value.apply(id, triagePath[2], me.userId)) }
      }
    }

    // --- recorder (docs/auto-tests.md §6.3) -----------------------------------------

    const startRecording = /^\/api\/teams\/([^/]+)\/recordings$/.exec(url.pathname)
    const recordingPath = /^\/api\/recordings\/([^/]+)\/(input|frame|finish)$/.exec(url.pathname)
    if (startRecording !== null || recordingPath !== null) {
      const recorder = yield* Effect.serviceOption(RecorderService)
      if (recorder._tag === "None") return { status: 503, payload: { tag: "Unavailable", message: "Recording needs a browser runner on this server." } }
      if (startRecording !== null && method === "POST") {
        const view = yield* recorder.value.start(startRecording[1] as string, {
          startUrl: String(body?.["startUrl"] ?? ""),
          ...(typeof body?.["browser"] === "string" ? { browser: body["browser"] } : {}),
          ...(typeof body?.["device"] === "string" ? { device: body["device"] } : {}),
        }, me.userId)
        return { status: 201, payload: view }
      }
      if (recordingPath !== null) {
        const id = recordingPath[1] as string
        if (recordingPath[2] === "frame" && method === "GET") {
          const frame = yield* recorder.value.frame(id, me.userId)
          if (Option.isNone(frame)) return { status: 404, payload: { tag: "NotFound", message: "Not found" } }
          return { status: "binary", contentType: "image/jpeg", bytes: frame.value, noStore: true }
        }
        if (recordingPath[2] === "finish" && method === "POST") return { status: 200, payload: yield* recorder.value.finish(id, me.userId) }
        if (recordingPath[2] === "input" && method === "POST") {
          const input = recorderInput(body)
          if (input === undefined) return { status: 400, payload: { tag: "ValidationError", message: "Send a click, some text, a key, an option or an address." } }
          return { status: 200, payload: yield* recorder.value.record(id, input, me.userId) }
        }
      }
    }

    const tidyPath = /^\/api\/teams\/([^/]+)\/auto-tests\/tidy$/.exec(url.pathname)
    if (tidyPath !== null && method === "POST") {
      if (aiJobs._tag === "None") return { status: 503, payload: { tag: "Unavailable", message: "AI needs auto tests and SECRETS_ENCRYPTION_KEY on this server." } }
      const job = yield* aiJobs.value.startTidy(tidyPath[1] as string, String(body?.["draft"] ?? ""), me.userId, {
        ...(typeof body?.["browser"] === "string" ? { browser: body["browser"] } : {}),
        ...(typeof body?.["device"] === "string" ? { device: body["device"] } : {}),
      })
      return { status: 202, payload: job }
    }

    // --- AI: settings and jobs (docs/auto-tests.md §6) -----------------------------

    const teamAiPath = /^\/api\/teams\/([^/]+)\/ai$/.exec(url.pathname)
    if (teamAiPath !== null) {
      if (teamAi._tag === "None") {
        return { status: 503, payload: { tag: "Unavailable", message: "AI settings need SECRETS_ENCRYPTION_KEY to be set on this server." } }
      }
      const teamId = teamAiPath[1] as string
      if (method === "GET") return { status: 200, payload: yield* teamAi.value.get(teamId, me.userId) }
      if (method === "PUT") {
        const view = yield* teamAi.value.save(teamId, {
          provider: String(body?.["provider"] ?? ""),
          model: String(body?.["model"] ?? ""),
          ...(typeof body?.["baseUrl"] === "string" ? { baseUrl: body["baseUrl"] } : {}),
          ...(typeof body?.["apiKey"] === "string" && body["apiKey"] !== "" ? { apiKey: Redacted.make(body["apiKey"]) } : {}),
        }, me.userId)
        return { status: 200, payload: view }
      }
      if (method === "DELETE") {
        yield* teamAi.value.remove(teamId, me.userId)
        return { status: 204, payload: undefined }
      }
    }

    const fixPath = /^\/api\/monitors\/([^/]+)\/fix$/.exec(url.pathname)
    if (fixPath !== null && method === "POST") {
      if (aiJobs._tag === "None") {
        return { status: 503, payload: { tag: "Unavailable", message: "Fix suggestions need auto tests and SECRETS_ENCRYPTION_KEY on this server." } }
      }
      const job = yield* aiJobs.value.startRepair(fixPath[1] as string, me.userId, typeof body?.["checkId"] === "string" ? body["checkId"] : undefined)
      return { status: 202, payload: job }
    }

    const authorPath = /^\/api\/teams\/([^/]+)\/auto-tests\/author$/.exec(url.pathname)
    const jobPath = /^\/api\/ai-jobs\/([^/]+)$/.exec(url.pathname)
    const jobStopPath = /^\/api\/ai-jobs\/([^/]+)\/stop$/.exec(url.pathname)
    if (authorPath !== null || jobPath !== null || jobStopPath !== null) {
      if (aiJobs._tag === "None") {
        return { status: 503, payload: { tag: "Unavailable", message: "AI authoring needs auto tests and SECRETS_ENCRYPTION_KEY on this server." } }
      }
      if (authorPath !== null && method === "POST") {
        const job = yield* aiJobs.value.startAuthoring(authorPath[1] as string, {
          startUrl: String(body?.["startUrl"] ?? ""),
          goal: String(body?.["goal"] ?? ""),
          ...(typeof body?.["hints"] === "string" ? { hints: body["hints"] } : {}),
          ...(typeof body?.["browser"] === "string" ? { browser: body["browser"] } : {}),
          ...(typeof body?.["device"] === "string" ? { device: body["device"] } : {}),
        }, me.userId)
        return { status: 202, payload: job }
      }
      if (jobPath !== null && method === "GET") {
        const after = Number(url.searchParams.get("after") ?? "0")
        return { status: 200, payload: yield* aiJobs.value.get(jobPath[1] as string, me.userId, Number.isFinite(after) ? after : 0) }
      }
      if (jobStopPath !== null && method === "POST") {
        return { status: 200, payload: yield* aiJobs.value.stop(jobStopPath[1] as string, me.userId) }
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
        if ("webResponse" in result && result.webResponse !== undefined) {
          sendWebResponse(res, result.webResponse).catch(() => {
            send(res, 500, { tag: "InternalError", message: "Internal error" })
          })
        } else if ("bytes" in result && result.bytes !== undefined) {
          const noStore = "noStore" in result && result.noStore === true
          res.writeHead(200, { "content-type": result.contentType ?? "application/octet-stream", "cache-control": noStore ? "no-store" : "private, max-age=86400" })
          res.end(Buffer.from(result.bytes))
        } else if (typeof result.status === "number") {
          send(
            res,
            result.status,
            "payload" in result ? result.payload : undefined,
            "headers" in result ? result.headers : {},
          )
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

export const startTestServer = async (overrides: Partial<StartServerOptions> = {}): Promise<TestServer> =>
  startServer({
    port: 0,
    databaseUrl: requireEnv("DATABASE_URL"),
    secret: requireEnv("BETTER_AUTH_SECRET"),
    ...autoTestOptionsFromEnv(process.env),
    ...overrides,
  })
