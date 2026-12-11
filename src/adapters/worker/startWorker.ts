import { Effect, ManagedRuntime } from "effect"
import { BrowserWorker } from "../../application/jobs/BrowserWorker.ts"
import { CoreServicesLive, withWorker, type AutoTestServerOptions, type StartServerOptions } from "../http/server.ts"

// A browser worker process (J5): the API's services without HTTP, polling the
// job queue with its own browsers. Run as many as the load needs; they share
// the queue in Postgres.

export interface WorkerHandle {
  /** Stops claiming, waits for runs in progress (up to `drainMs`), then closes. */
  readonly close: (drainMs?: number) => Promise<void>
}

export const startWorker = async (options: {
  readonly databaseUrl: string
  readonly autoTests: AutoTestServerOptions
  readonly secretsEncryptionKey?: string
  readonly aiProviders?: StartServerOptions["aiProviders"]
  readonly artifacts?: StartServerOptions["artifacts"]
}): Promise<WorkerHandle> => {
  const runtime = ManagedRuntime.make(withWorker(CoreServicesLive(options.databaseUrl, {
    autoTests: options.autoTests,
    ...(options.secretsEncryptionKey === undefined ? {} : { secretsEncryptionKey: options.secretsEncryptionKey }),
    ...(options.aiProviders === undefined ? {} : { aiProviders: options.aiProviders }),
    ...(options.artifacts === undefined ? {} : { artifacts: options.artifacts }),
  }), options.autoTests))
  // Building the services starts the poll loop.
  await runtime.runPromise(Effect.asVoid(BrowserWorker))
  return {
    close: async (drainMs = 300_000) => {
      await runtime.runPromise(Effect.gen(function*() {
        const worker = yield* BrowserWorker
        yield* worker.stop
        yield* worker.drain(drainMs)
      }))
      await runtime.dispose()
    },
  }
}
