import { Context, Effect, Layer, type Redacted } from "effect"
import type { ModelChoice, ProviderId } from "../../domain/ai/ModelChoice.ts"
import { PROVIDER_LABELS, validateModelChoice } from "../../domain/ai/ModelChoice.ts"
import { ModelError } from "../../domain/errors.ts"
import type { LanguageModelShape } from "./LanguageModel.ts"

// Turns a team's saved choice and key into a LanguageModel. Each provider is an
// adapter registered here; which ones exist is decided where the app is wired
// (server composition, tests), not by the code that uses a model.
//
// Usage in an AI feature:
//   const model = yield* (yield* ModelProviders).connect(settings.choice, settings.key)
//   yield* authorAutoTest(goal).pipe(Effect.provideService(LanguageModel, model))

/** Builds a model client for one provider. The key stays Redacted until the adapter sends it. */
export type ProviderAdapter = (choice: ModelChoice, apiKey: Redacted.Redacted<string>) => Effect.Effect<LanguageModelShape, ModelError>

export class ModelProviders extends Context.Service<ModelProviders, {
  /** Providers this deployment can talk to, for the settings page. */
  readonly available: ReadonlyArray<ProviderId>
  readonly connect: (choice: ModelChoice, apiKey: Redacted.Redacted<string>) => Effect.Effect<LanguageModelShape, ModelError>
}>()("ferrit/ModelProviders") {
  /** A registry from the given adapters. Production wiring passes the real ones; tests pass fakes. */
  static readonly layer = (adapters: Partial<Record<ProviderId, ProviderAdapter>>) =>
    Layer.succeed(
      ModelProviders,
      ModelProviders.of({
        available: Object.keys(adapters) as ReadonlyArray<ProviderId>,
        connect: (choice, apiKey) =>
          Effect.gen(function*() {
            const problems = validateModelChoice(choice)
            if (problems.length > 0) {
              return yield* new ModelError({ kind: "InvalidRequest", provider: choice.provider, message: problems.join(" "), retryable: false })
            }
            const adapter = adapters[choice.provider]
            if (adapter === undefined) {
              return yield* new ModelError({
                kind: "UnsupportedProvider",
                provider: choice.provider,
                message: `${PROVIDER_LABELS[choice.provider]} isn't available on this Ferrit server.`,
                retryable: false,
              })
            }
            return yield* adapter(choice, apiKey)
          }),
      }),
    )
}
