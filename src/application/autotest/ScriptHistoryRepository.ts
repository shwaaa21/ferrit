import { Context, Effect, Layer, Option } from "effect"
import type { AutoTestTriage, ScriptAuthor, ScriptVersion } from "../../domain/autotest/ScriptHistory.ts"
import type { RepositoryError } from "../../domain/errors.ts"
import type { DateTime } from "effect"

// Script versions and AI triages for auto tests (docs/auto-tests.md §6.4a).

export class ScriptVersionRepository extends Context.Service<ScriptVersionRepository, {
  /** Records a new version after the latest; returns it. */
  readonly append: (monitorId: string, script: string, author: ScriptAuthor, now: DateTime.Utc, note?: string) => Effect.Effect<ScriptVersion, RepositoryError>
  /** Newest first. */
  readonly list: (monitorId: string, limit: number) => Effect.Effect<ReadonlyArray<ScriptVersion>, RepositoryError>
}>()("ferrit/ScriptVersionRepository") {
  static readonly layerInMemory = Layer.effect(
    ScriptVersionRepository,
    Effect.sync(() => {
      const versions = new Map<string, Array<ScriptVersion>>()
      return ScriptVersionRepository.of({
        append: (monitorId, script, author, now, note) =>
          Effect.sync(() => {
            const list = versions.get(monitorId) ?? []
            const version: ScriptVersion = { monitorId, version: list.length + 1, script, createdAt: now, author, ...(note === undefined ? {} : { note }) }
            versions.set(monitorId, [...list, version])
            return version
          }),
        list: (monitorId, limit) => Effect.succeed([...(versions.get(monitorId) ?? [])].reverse().slice(0, limit)),
      })
    }),
  )
}

export class TriageRepository extends Context.Service<TriageRepository, {
  readonly save: (triage: AutoTestTriage) => Effect.Effect<void, RepositoryError>
  readonly findById: (id: string) => Effect.Effect<Option.Option<AutoTestTriage>, RepositoryError>
  /** The newest triage of a monitor. */
  readonly latest: (monitorId: string) => Effect.Effect<Option.Option<AutoTestTriage>, RepositoryError>
}>()("ferrit/TriageRepository") {
  static readonly layerInMemory = Layer.effect(
    TriageRepository,
    Effect.sync(() => {
      const triages = new Map<string, AutoTestTriage>()
      return TriageRepository.of({
        save: (triage) => Effect.sync(() => void triages.set(triage.id, triage)),
        findById: (id) => Effect.succeed(Option.fromUndefinedOr(triages.get(id))),
        latest: (monitorId) =>
          Effect.succeed(Option.fromUndefinedOr(
            [...triages.values()].filter((t) => t.monitorId === monitorId).sort((a, b) => b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds)[0],
          )),
      })
    }),
  )
}
