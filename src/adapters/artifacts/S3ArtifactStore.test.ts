import { createServer, type Server } from "node:http"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Effect, Option } from "effect"
import { ArtifactStore } from "../../application/artifacts/ArtifactStore.ts"
import { S3ArtifactStore } from "./S3ArtifactStore.ts"

// The S3 store through the real AWS SDK, against a tiny fake S3 that answers
// path-style PutObject and GetObject: checks the requests and the 404 handling.

let server: Server
let endpoint: string
const objects = new Map<string, { readonly body: Buffer; readonly type: string }>()
const requests: Array<{ readonly method: string; readonly url: string; readonly auth: boolean }> = []

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Array<Buffer> = []
    req.on("data", (c: Buffer) => chunks.push(c))
    req.on("end", () => {
      const path = (req.url ?? "").split("?")[0] ?? ""
      requests.push({ method: req.method ?? "", url: path, auth: (req.headers["authorization"] ?? "").toString().startsWith("AWS4-HMAC-SHA256") })
      if (req.method === "PUT") {
        objects.set(path, { body: Buffer.concat(chunks), type: String(req.headers["content-type"] ?? "") })
        res.writeHead(200, { etag: '"x"' })
        return res.end()
      }
      const found = objects.get(path)
      if (found === undefined) {
        res.writeHead(404, { "content-type": "application/xml" })
        return res.end("<?xml version=\"1.0\"?><Error><Code>NoSuchKey</Code><Message>missing</Message></Error>")
      }
      res.writeHead(200, { "content-type": found.type, "content-length": String(found.body.length) })
      res.end(found.body)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
  const address = server.address()
  endpoint = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

const run = <A, E>(program: Effect.Effect<A, E, ArtifactStore>) =>
  Effect.runPromise(Effect.scoped(program.pipe(Effect.provide(S3ArtifactStore.layer({
    bucket: "ferrit-artifacts",
    region: "eu-west-2",
    prefix: "test/",
    endpoint,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  })))))

describe("S3ArtifactStore", () => {
  it("puts and gets an object under the prefix, signed, with its content type", async () => {
    const found = await run(Effect.gen(function*() {
      const store = yield* ArtifactStore
      yield* store.put("runs/m1/c1/0.png", { bytes: new Uint8Array([137, 80, 78, 71]), contentType: "image/png" })
      return yield* store.get("runs/m1/c1/0.png")
    }))
    expect(Option.getOrThrow(found)).toEqual({ bytes: new Uint8Array([137, 80, 78, 71]), contentType: "image/png" })
    expect(requests.find((r) => r.method === "PUT")).toEqual({ method: "PUT", url: "/ferrit-artifacts/test/runs/m1/c1/0.png", auth: true })
  })

  it("returns nothing for a missing object", async () => {
    const missing = await run(Effect.gen(function*() {
      return yield* (yield* ArtifactStore).get("runs/m1/none.png")
    }))
    expect(Option.isNone(missing)).toBe(true)
  })
})
