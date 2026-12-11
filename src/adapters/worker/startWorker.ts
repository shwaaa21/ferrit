import { createServer, type Server } from "node:http"
import { Effect, ManagedRuntime } from "effect"
import { BrowserWorker } from "../../application/jobs/BrowserWorker.ts"
import { CoreServicesLive, withWorker, type AutoTestServerOptions, type StartServerOptions } from "../http/server.ts"

// A browser worker process (J5): the API's services without the API, polling
// the job queue with its own browsers. Run as many as the load needs; they
// share the queue in Postgres. Optionally answers health checks on
// `GET /healthz` (200 while polling normally, 503 otherwise) for Docker, ECS
// or a load balancer.

export interface WorkerHandle {
  /** Stops claiming, lets runs finish for up to `drainMs`, hands the rest back to the queue, then closes. */
  readonly close: (drainMs?: number) => Promise<{ readonly released: number }>
  /** The health endpoint's port, when there is one. */
  readonly healthPort?: number
}

export const startWorker = async (options: {
  readonly databaseUrl: string
  readonly autoTests: AutoTestServerOptions
  readonly secretsEncryptionKey?: string
  readonly aiProviders?: StartServerOptions["aiProviders"]
  readonly artifacts?: StartServerOptions["artifacts"]
  /** How alert emails are sent. Default: written to the log. */
  readonly email?: StartServerOptions["email"]
  /** Serve `GET /healthz` on this port (0 for any free one). */
  readonly healthPort?: number
}): Promise<WorkerHandle> => {
  const runtime = ManagedRuntime.make(withWorker(CoreServicesLive(options.databaseUrl, {
    autoTests: options.autoTests,
    ...(options.secretsEncryptionKey === undefined ? {} : { secretsEncryptionKey: options.secretsEncryptionKey }),
    ...(options.aiProviders === undefined ? {} : { aiProviders: options.aiProviders }),
    ...(options.artifacts === undefined ? {} : { artifacts: options.artifacts }),
    ...(options.email === undefined ? {} : { email: options.email }),
  }), options.autoTests))
  // Building the services starts the poll loop.
  await runtime.runPromise(Effect.asVoid(BrowserWorker))

  let health: Server | undefined
  if (options.healthPort !== undefined) {
    const server = createServer((req, res) => {
      if (req.method !== "GET" || req.url !== "/healthz") {
        res.writeHead(404).end()
        return
      }
      runtime.runPromise(Effect.flatMap(BrowserWorker, (worker) => worker.health)).then(
        (state) => {
          res.writeHead(state.ok ? 200 : 503, { "content-type": "application/json" })
          res.end(JSON.stringify(state))
        },
        () => res.writeHead(503).end(),
      )
    })
    await new Promise<void>((resolve) => server.listen(options.healthPort, resolve))
    health = server
  }
  const address = health?.address()

  return {
    ...(typeof address === "object" && address !== null ? { healthPort: address.port } : {}),
    close: async (drainMs = 300_000) => {
      const result = await runtime.runPromise(Effect.flatMap(BrowserWorker, (worker) => worker.shutdown(drainMs)))
      await new Promise<void>((resolve) => (health === undefined ? resolve() : health.close(() => resolve())))
      await runtime.dispose()
      return result
    },
  }
}
