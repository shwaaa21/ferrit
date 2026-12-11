import { DateTime, Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { ArtifactStore } from "../../src/application/artifacts/ArtifactStore.ts"

// The rules every ArtifactStore keeps: in memory, on disk, and in S3.

export const artifactStoreContract = (name: string, run: <A, E>(program: Effect.Effect<A, E, ArtifactStore>) => Promise<A>, prefix = "") => {
  describe(`ArtifactStore contract (${name})`, () => {
    it("stores bytes with their content type, and returns nothing for a missing key", async () => {
      const result = await run(Effect.gen(function*() {
        const store = yield* ArtifactStore
        yield* store.put(`${prefix}runs/m1/c1/0.png`, { bytes: new Uint8Array([137, 80, 78, 71]), contentType: "image/png" })
        return { found: yield* store.get(`${prefix}runs/m1/c1/0.png`), missing: yield* store.get(`${prefix}runs/m1/c1/9.png`) }
      }))
      expect(Option.getOrThrow(result.found)).toEqual({ bytes: new Uint8Array([137, 80, 78, 71]), contentType: "image/png" })
      expect(Option.isNone(result.missing)).toBe(true)
    })

    it("overwrites a key", async () => {
      const found = await run(Effect.gen(function*() {
        const store = yield* ArtifactStore
        yield* store.put(`${prefix}runs/m1/c2/video.webm`, { bytes: new Uint8Array([1]), contentType: "video/webm" })
        yield* store.put(`${prefix}runs/m1/c2/video.webm`, { bytes: new Uint8Array([2, 3]), contentType: "video/webm" })
        return yield* store.get(`${prefix}runs/m1/c2/video.webm`)
      }))
      expect(Option.getOrThrow(found).bytes).toEqual(new Uint8Array([2, 3]))
    })

    it("removes what was stored before a cutoff", async () => {
      const result = await run(Effect.gen(function*() {
        const store = yield* ArtifactStore
        yield* store.put(`${prefix}runs/m1/old/0.png`, { bytes: new Uint8Array([1]), contentType: "image/png" })
        const kept = yield* store.removeBefore(DateTime.makeUnsafe(Date.now() - 60_000))
        const stillThere = yield* store.get(`${prefix}runs/m1/old/0.png`)
        yield* store.removeBefore(DateTime.makeUnsafe(Date.now() + 60_000))
        return { kept, stillThere, gone: yield* store.get(`${prefix}runs/m1/old/0.png`) }
      }))
      expect(Option.isSome(result.stillThere)).toBe(true)
      expect(Option.isNone(result.gone)).toBe(true)
    })
  })
}
