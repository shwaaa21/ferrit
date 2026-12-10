import { Context, DateTime, Effect, Layer, Redacted } from "effect"
import type { RepositoryError } from "../../domain/errors.ts"

// Team secrets for auto tests ({{secret.NAME}}). Values can be written, removed
// and resolved for a run, but never listed: the API and UI only ever see names.
// The Drizzle adapter encrypts values at rest.

export interface SecretInfo {
  readonly name: string
  readonly updatedAt: DateTime.Utc
  readonly updatedByUserId: string
}

export class SecretStore extends Context.Service<SecretStore, {
  readonly list: (teamId: string) => Effect.Effect<ReadonlyArray<SecretInfo>, RepositoryError>
  readonly set: (
    teamId: string,
    name: string,
    value: Redacted.Redacted<string>,
    actorUserId: string,
    now: DateTime.Utc,
  ) => Effect.Effect<void, RepositoryError>
  /** True when a secret was removed. */
  readonly remove: (teamId: string, name: string) => Effect.Effect<boolean, RepositoryError>
  /** The values of the named secrets that exist; missing names are simply absent. */
  readonly resolve: (
    teamId: string,
    names: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyMap<string, Redacted.Redacted<string>>, RepositoryError>
}>()("ferrit/SecretStore") {
  static readonly layerInMemory = Layer.effect(
    SecretStore,
    Effect.sync(() => {
      const store = new Map<string, { readonly info: SecretInfo; readonly value: Redacted.Redacted<string> }>()
      const key = (teamId: string, name: string) => `${teamId}\u0000${name}`
      return SecretStore.of({
        list: (teamId) =>
          Effect.succeed(
            [...store.entries()].filter(([k]) => k.startsWith(`${teamId}\u0000`)).map(([, v]) => v.info).sort((a, b) => a.name.localeCompare(b.name)),
          ),
        set: (teamId, name, value, actorUserId, now) =>
          Effect.sync(() => {
            store.set(key(teamId, name), { info: { name, updatedAt: now, updatedByUserId: actorUserId }, value: Redacted.make(Redacted.value(value)) })
          }),
        remove: (teamId, name) => Effect.sync(() => store.delete(key(teamId, name))),
        resolve: (teamId, names) =>
          Effect.sync(() => {
            const out = new Map<string, Redacted.Redacted<string>>()
            for (const name of names) {
              const found = store.get(key(teamId, name))
              if (found !== undefined) out.set(name, found.value)
            }
            return out
          }),
      })
    }),
  )
}
