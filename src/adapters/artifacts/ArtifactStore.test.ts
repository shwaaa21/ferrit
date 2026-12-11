import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { Effect, Exit } from "effect"
import { ArtifactStore } from "../../application/artifacts/ArtifactStore.ts"
import { DiskArtifactStore } from "./DiskArtifactStore.ts"
import { artifactStoreContract } from "../../../test/test-layers/artifactStoreContract.ts"

const dir = mkdtempSync(join(tmpdir(), "ferrit-artifacts-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const memory = ArtifactStore.layerInMemory
artifactStoreContract("memory", (program) => Effect.runPromise(program.pipe(Effect.provide(memory))))
artifactStoreContract("disk", (program) => Effect.runPromise(program.pipe(Effect.provide(DiskArtifactStore.layer(dir)))))

describe("DiskArtifactStore", () => {
  it("refuses keys that could leave its directory", async () => {
    const exit = await Effect.runPromiseExit(Effect.gen(function*() {
      yield* (yield* ArtifactStore).put("../escape.png", { bytes: new Uint8Array([1]), contentType: "image/png" })
    }).pipe(Effect.provide(DiskArtifactStore.layer(dir))))
    expect(Exit.isFailure(exit)).toBe(true)
  })
})
