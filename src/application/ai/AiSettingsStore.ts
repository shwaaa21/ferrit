import { Context, type DateTime, Effect, Layer, Option, Redacted } from "effect"
import type { ModelChoice } from "../../domain/ai/ModelChoice.ts"
import type { RepositoryError } from "../../domain/errors.ts"

// A team's AI provider settings (docs/auto-tests.md §6.5). The key is written
// and read back only to call the provider; the API shows its last four
// characters. The Drizzle adapter encrypts it at rest.

export interface AiSettingsInfo {
  readonly choice: ModelChoice
  /** The key's last four characters, for "••••1234". */
  readonly keyLast4: string
  readonly updatedAt: DateTime.Utc
  readonly updatedByUserId: string
}

export class AiSettingsStore extends Context.Service<AiSettingsStore, {
  readonly get: (teamId: string) => Effect.Effect<Option.Option<AiSettingsInfo>, RepositoryError>
  /** The settings with the decrypted key, for calling the provider. */
  readonly getWithKey: (teamId: string) => Effect.Effect<Option.Option<{ readonly choice: ModelChoice; readonly key: Redacted.Redacted<string> }>, RepositoryError>
  readonly save: (
    teamId: string,
    choice: ModelChoice,
    key: Redacted.Redacted<string>,
    actorUserId: string,
    now: DateTime.Utc,
  ) => Effect.Effect<void, RepositoryError>
  /** True when settings were removed. */
  readonly remove: (teamId: string) => Effect.Effect<boolean, RepositoryError>
}>()("ferrit/AiSettingsStore") {
  static readonly layerInMemory = Layer.effect(
    AiSettingsStore,
    Effect.sync(() => {
      const store = new Map<string, { readonly info: AiSettingsInfo; readonly key: Redacted.Redacted<string> }>()
      return AiSettingsStore.of({
        get: (teamId) => Effect.sync(() => Option.map(Option.fromUndefinedOr(store.get(teamId)), (row) => row.info)),
        getWithKey: (teamId) => Effect.sync(() => Option.map(Option.fromUndefinedOr(store.get(teamId)), (row) => ({ choice: row.info.choice, key: row.key }))),
        save: (teamId, choice, key, actorUserId, now) =>
          Effect.sync(() => {
            const raw = Redacted.value(key)
            store.set(teamId, { info: { choice, keyLast4: raw.slice(-4), updatedAt: now, updatedByUserId: actorUserId }, key: Redacted.make(raw) })
          }),
        remove: (teamId) => Effect.sync(() => store.delete(teamId)),
      })
    }),
  )
}
