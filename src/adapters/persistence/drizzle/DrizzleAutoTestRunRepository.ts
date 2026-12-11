import { and, eq } from "drizzle-orm"
import { Effect, Layer, Option } from "effect"
import { ArtifactStore } from "../../../application/artifacts/ArtifactStore.ts"
import { AutoTestRunRepository, toStored, type StoredAutoTestRun } from "../../../application/autotest/AutoTestRunRepository.ts"
import { RepositoryError } from "../../../domain/errors.ts"
import { Db } from "./Db.ts"
import { attempt } from "./effect.ts"
import { autoTestRuns, autoTestScreenshots } from "./schema.ts"

// Run details in Postgres; their images and videos in the artefact store when
// the server has one (J5). Without a store, screenshots are kept inline and
// videos are dropped. Runs saved before the store keep their inline images.

const keyFor = (monitorId: string, checkId: string, file: string) => `runs/${monitorId}/${checkId}/${file}`

export const DrizzleAutoTestRunRepositoryLayer = Layer.effect(
  AutoTestRunRepository,
  Effect.gen(function*() {
    const db = yield* Db
    const store = yield* Effect.serviceOption(ArtifactStore)

    const findRun = (checkId: string) =>
      attempt("AutoTestRunRepository.findByCheckId", () => db.select().from(autoTestRuns).where(eq(autoTestRuns.checkId, checkId)).limit(1)).pipe(
        Effect.flatMap((rows) => {
          const row = rows[0]
          if (row === undefined) return Effect.succeed(Option.none<StoredAutoTestRun>())
          return Effect.try({
            try: () => Option.some<StoredAutoTestRun>({ checkId: row.checkId, monitorId: row.monitorId, result: JSON.parse(row.resultJson) }),
            catch: (cause) => new RepositoryError({ cause, operation: `AutoTestRunRepository.parse ${checkId}` }),
          })
        }),
      )

    return AutoTestRunRepository.of({
      save: (checkId, monitorId, result) =>
        Effect.gen(function*() {
          // Images and video first: a run row never points at something missing.
          const keys: Array<string | null> = []
          for (const [position, shot] of result.screenshots.entries()) {
            if (store._tag === "None") {
              keys.push(null)
              continue
            }
            const key = keyFor(monitorId, checkId, `${position}.png`)
            yield* store.value.put(key, { bytes: shot.png, contentType: "image/png" })
            keys.push(key)
          }
          const keepVideo = store._tag === "Some" && result.video !== undefined
          if (keepVideo && result.video !== undefined) {
            yield* store.value.put(keyFor(monitorId, checkId, "failure.webm"), { bytes: result.video, contentType: "video/webm" })
          }
          const { video: _video, ...withoutVideo } = result
          const stored = toStored(checkId, monitorId, keepVideo ? result : withoutVideo)
          yield* attempt("AutoTestRunRepository.save", () =>
            db.transaction(async (tx) => {
              await tx.insert(autoTestRuns).values({ checkId, monitorId, resultJson: JSON.stringify(stored.result) })
              if (result.screenshots.length > 0) {
                await tx.insert(autoTestScreenshots).values(result.screenshots.map((shot, position) => {
                  const key = keys[position] ?? null
                  return { checkId, position, name: shot.name, line: shot.line, artifactKey: key, pngBase64: key === null ? Buffer.from(shot.png).toString("base64") : null }
                }))
              }
            }))
        }),
      findByCheckId: findRun,
      screenshot: (checkId, index) =>
        attempt("AutoTestRunRepository.screenshot", () =>
          db.select({ png: autoTestScreenshots.pngBase64, key: autoTestScreenshots.artifactKey }).from(autoTestScreenshots)
            .where(and(eq(autoTestScreenshots.checkId, checkId), eq(autoTestScreenshots.position, index))).limit(1)).pipe(
            Effect.flatMap((rows) => {
              const row = rows[0]
              if (row === undefined) return Effect.succeed(Option.none<Uint8Array>())
              if (row.png !== null) return Effect.succeed(Option.some(new Uint8Array(Buffer.from(row.png, "base64"))))
              if (row.key === null || store._tag === "None") return Effect.succeed(Option.none<Uint8Array>())
              return store.value.get(row.key).pipe(Effect.map(Option.map((artifact) => artifact.bytes)))
            }),
          ),
      video: (checkId) =>
        Effect.gen(function*() {
          const run = yield* findRun(checkId)
          if (Option.isNone(run) || run.value.result.hasVideo !== true || store._tag === "None") return Option.none<Uint8Array>()
          const artifact = yield* store.value.get(keyFor(run.value.monitorId, checkId, "failure.webm"))
          return Option.map(artifact, (a) => a.bytes)
        }),
    })
  }),
)
