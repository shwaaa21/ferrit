import { Context, DateTime, Effect, Layer, Option, Redacted } from "effect"
import { maskKey, PROVIDER_LABELS, ratingFor, SUGGESTED_MODELS, validateModelChoice, type ModelChoice, type ModelRating, type ProviderId } from "../../domain/ai/ModelChoice.ts"
import { AiNotConfigured, type ModelError, type NotAuthorized, NotFound, type RepositoryError, ValidationError } from "../../domain/errors.ts"
import { Clock } from "../Clock.ts"
import { PolicyService } from "../PolicyService.ts"
import { AiSettingsStore } from "./AiSettingsStore.ts"
import type { LanguageModelShape } from "./LanguageModel.ts"
import { ModelProviders } from "./ModelProviders.ts"

// Settings → AI (docs/auto-tests.md §6.5, ADR-020). Anyone in a team can see
// which provider and model it uses; only admins connect or remove a key. A key
// is tried with one tiny request before it is saved, and never returned.

export interface TeamAiView {
  /** Providers this server can talk to, with the model Ferrit suggests for each. */
  readonly providers: ReadonlyArray<{ readonly id: ProviderId; readonly label: string; readonly suggestedModel?: string }>
  readonly settings?: {
    readonly provider: ProviderId
    readonly model: string
    readonly baseUrl?: string
    /** `••••1234` */
    readonly keyHint: string
    readonly rating: ModelRating
    readonly updatedAt: string
  }
}

export interface SaveAiSettings {
  readonly provider: string
  readonly model: string
  readonly baseUrl?: string
  /** Required the first time and when the provider changes; omit to keep the saved key. */
  readonly apiKey?: Redacted.Redacted<string>
}

export const MAX_KEY_LENGTH = 512

export class TeamAiService extends Context.Service<TeamAiService, {
  readonly get: (teamId: string, actorUserId: string) => Effect.Effect<TeamAiView, NotAuthorized | RepositoryError>
  /** Validates, tries the key with the provider, then saves. */
  readonly save: (teamId: string, input: SaveAiSettings, actorUserId: string) => Effect.Effect<TeamAiView, ValidationError | ModelError | NotAuthorized | RepositoryError>
  readonly remove: (teamId: string, actorUserId: string) => Effect.Effect<void, NotFound | NotAuthorized | RepositoryError>
  /**
   * The team's model, for an AI feature. Not authorization-checked: callers
   * have already checked the actor may use the feature on this team.
   */
  readonly modelFor: (teamId: string) => Effect.Effect<LanguageModelShape, AiNotConfigured | ModelError | RepositoryError>
}>()("ferrit/TeamAiService") {
  static readonly layer = Layer.effect(
    TeamAiService,
    Effect.gen(function*() {
      const store = yield* AiSettingsStore
      const providers = yield* ModelProviders
      const policy = yield* PolicyService
      const clock = yield* Clock

      const view = (settings: Option.Option<Parameters<typeof toSettings>[0]>): TeamAiView => ({
        providers: providers.available.map((id) => ({
          id,
          label: PROVIDER_LABELS[id],
          ...(SUGGESTED_MODELS[id] === undefined ? {} : { suggestedModel: SUGGESTED_MODELS[id] }),
        })),
        ...(Option.isSome(settings) ? { settings: toSettings(settings.value) } : {}),
      })

      /** One short request: proves the key, the model id and the endpoint all work. */
      const tryKey = (choice: ModelChoice, key: Redacted.Redacted<string>) =>
        Effect.gen(function*() {
          const model = yield* providers.connect(choice, key)
          yield* model.respond({
            system: "Reply with the single word OK.",
            messages: [{ role: "user", content: [{ type: "text", text: "Connection test from Ferrit." }] }],
            tools: [],
            maxOutputTokens: 1024,
            effort: "low",
          })
        })

      return TeamAiService.of({
        get: Effect.fn("TeamAiService.get")(function*(teamId: string, actorUserId: string) {
          yield* policy.require(teamId, actorUserId, "read")
          return view(yield* store.get(teamId))
        }),
        save: Effect.fn("TeamAiService.save")(function*(teamId: string, input: SaveAiSettings, actorUserId: string) {
          yield* policy.require(teamId, actorUserId, "admin")
          const choice: ModelChoice = {
            provider: input.provider as ProviderId,
            model: input.model.trim(),
            ...(input.baseUrl === undefined || input.baseUrl.trim() === "" ? {} : { baseUrl: input.baseUrl.trim() }),
          }
          const problems = validateModelChoice(choice)
          if (problems.length > 0) return yield* new ValidationError({ field: "model", message: problems.join(" ") })
          if (!providers.available.includes(choice.provider)) {
            return yield* new ValidationError({ field: "provider", message: `${PROVIDER_LABELS[choice.provider]} isn't available on this Ferrit server.` })
          }
          const existing = yield* store.getWithKey(teamId)
          const typed = input.apiKey === undefined ? undefined : Redacted.value(input.apiKey).trim()
          const key = typed !== undefined && typed !== ""
            ? Redacted.make(typed)
            : Option.isSome(existing) && existing.value.choice.provider === choice.provider
            ? existing.value.key
            : undefined
          if (key === undefined) return yield* new ValidationError({ field: "apiKey", message: `Paste your ${PROVIDER_LABELS[choice.provider]} API key.` })
          if (Redacted.value(key).length > MAX_KEY_LENGTH) return yield* new ValidationError({ field: "apiKey", message: "That doesn't look like an API key: it's too long." })
          yield* tryKey(choice, key).pipe(
            Effect.catchTag("ModelError", (error): Effect.Effect<never, ValidationError | ModelError> =>
              error.kind === "Auth" || error.kind === "InvalidRequest" || error.kind === "UnsupportedProvider"
                ? Effect.fail(new ValidationError({ field: error.kind === "Auth" ? "apiKey" : "model", message: error.message }))
                : Effect.fail(error)),
          )
          yield* store.save(teamId, choice, key, actorUserId, yield* clock.now)
          return view(yield* store.get(teamId))
        }),
        remove: Effect.fn("TeamAiService.remove")(function*(teamId: string, actorUserId: string) {
          yield* policy.require(teamId, actorUserId, "admin")
          if (!(yield* store.remove(teamId))) return yield* new NotFound({ resource: "ai settings", id: teamId })
        }),
        modelFor: Effect.fn("TeamAiService.modelFor")(function*(teamId: string) {
          const saved = yield* store.getWithKey(teamId)
          if (Option.isNone(saved)) {
            return yield* new AiNotConfigured({ message: "This team hasn't connected an AI provider yet. An admin can add one in Settings → AI." })
          }
          return yield* providers.connect(saved.value.choice, saved.value.key)
        }),
      })
    }),
  )
}

const toSettings = (info: { readonly choice: ModelChoice; readonly keyLast4: string; readonly updatedAt: DateTime.Utc }): NonNullable<TeamAiView["settings"]> => ({
  provider: info.choice.provider,
  model: info.choice.model,
  ...(info.choice.baseUrl === undefined ? {} : { baseUrl: info.choice.baseUrl }),
  keyHint: maskKey(`xxxx${info.keyLast4}`),
  rating: ratingFor(info.choice.model),
  updatedAt: DateTime.formatIso(info.updatedAt),
})
