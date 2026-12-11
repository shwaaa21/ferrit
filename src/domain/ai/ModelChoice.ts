// Which AI model a team uses for auto test authoring, recording clean-up and fix
// suggestions (docs/auto-tests.md §6, ADR-020). Teams bring their own provider
// account and key; Ferrit never bills for model usage. Pure data and rules.

/** Providers Ferrit can talk to. `openai-compatible` covers any endpoint speaking that API (gateways, self-hosted servers). */
export const PROVIDERS = ["anthropic", "openai", "google", "openai-compatible"] as const
export type ProviderId = (typeof PROVIDERS)[number]

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI",
  google: "Google (Gemini)",
  "openai-compatible": "OpenAI-compatible endpoint",
}

/**
 * The model Ferrit suggests per provider when a team adds a key. Teams can pick
 * any model their provider offers; these are just the starting point.
 * Only `anthropic` has a recommended default today: it is the provider the
 * evaluation set (docs/auto-tests.md §6.6) is run against first.
 */
export const SUGGESTED_MODELS: Partial<Record<ProviderId, string>> = {
  anthropic: "claude-opus-5-5",
}

export interface ModelChoice {
  readonly provider: ProviderId
  /** The provider's own model id, e.g. `claude-opus-5-5`. */
  readonly model: string
  /** Required for `openai-compatible`; ignored otherwise. */
  readonly baseUrl?: string
}

export const isProviderId = (value: string): value is ProviderId => (PROVIDERS as ReadonlyArray<string>).includes(value)

/**
 * Problems with a choice, in plain words; empty when it is usable. The key is
 * validated separately (by a test call), since only the provider can say
 * whether it works.
 */
export const validateModelChoice = (choice: ModelChoice): ReadonlyArray<string> => {
  const problems: Array<string> = []
  if (!isProviderId(choice.provider)) problems.push(`"${choice.provider}" isn't a provider Ferrit supports.`)
  if (choice.model.trim() === "") problems.push("Choose a model.")
  else if (!/^[\w.:/@-]+$/.test(choice.model.trim())) problems.push(`"${choice.model}" doesn't look like a model id.`)
  if (choice.provider === "openai-compatible") {
    if (choice.baseUrl === undefined || choice.baseUrl.trim() === "") {
      problems.push("An OpenAI-compatible endpoint needs its base URL, e.g. https://llm.example.com/v1.")
    } else {
      try {
        const url = new URL(choice.baseUrl)
        if (url.protocol !== "https:") problems.push("The endpoint must use https://.")
      } catch {
        problems.push(`"${choice.baseUrl}" isn't a URL.`)
      }
    }
  }
  return problems
}

/** How a saved key is shown back: never the key, only its last four characters. */
export const maskKey = (key: string): string => (key.length <= 4 ? "••••" : `••••${key.slice(-4)}`)

/**
 * How well a model does on Ferrit's evaluation set (docs/auto-tests.md §6.6).
 * Models are rated, not restricted: a team may pick any model its provider
 * offers. Update this only from an evaluation run.
 */
export type ModelRating = "recommended" | "works" | "untested"

export const MODEL_RATINGS: Readonly<Record<string, Exclude<ModelRating, "untested">>> = {
  "claude-opus-5-5": "recommended",
}

export const ratingFor = (model: string): ModelRating => MODEL_RATINGS[model.trim()] ?? "untested"

export const RATING_LABELS: Record<ModelRating, string> = {
  recommended: "Recommended",
  works: "Works",
  untested: "Untested",
}
