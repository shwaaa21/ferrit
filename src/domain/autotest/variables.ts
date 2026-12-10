// Filling in {{variables}} and keeping secrets out of everything a run reports
// (docs/auto-tests.md §3.5, §5.9). Pure: randomness and dates are passed in.

export interface VariableSources {
  /** Secret values by name, e.g. SHOP_PASSWORD. Only the runner holds these. */
  readonly secrets: ReadonlyMap<string, string>
  /** Values saved with `Remember … as name`. */
  readonly remembered: ReadonlyMap<string, string>
  /** `{{random.*}}` values for this run: generated once, so the same name gives the same value all run. */
  readonly random: ReadonlyMap<string, string>
  /** `{{today}}`, as YYYY-MM-DD. */
  readonly today: string
}

export type Resolved = { readonly ok: true; readonly value: string } | { readonly ok: false; readonly message: string }

/** Replaces every {{…}} in `text`. A name with no value is an error naming it (never an empty string). */
export const resolveVariables = (text: string, sources: VariableSources): Resolved => {
  let missing: string | undefined
  const value = text.replace(/\{\{\s*([^}]*?)\s*\}\}/g, (whole, name: string) => {
    const found = name.startsWith("secret.")
      ? sources.secrets.get(name.slice("secret.".length))
      : name.startsWith("random.")
      ? sources.random.get(name.slice("random.".length))
      : name === "today"
      ? sources.today
      : sources.remembered.get(name)
    if (found === undefined) {
      missing ??= name
      return whole
    }
    return found
  })
  if (missing === undefined) return { ok: true, value }
  return {
    ok: false,
    message: missing.startsWith("secret.")
      ? `the secret ${missing.slice("secret.".length)} isn't set for this auto test.`
      : `{{${missing}}} has no value yet.`,
  }
}

/**
 * Replaces every secret value in `text` with {{secret.NAME}}, longest first so a
 * secret containing another is masked whole. Values shorter than 3 characters
 * are left alone: masking them would garble ordinary text.
 */
export const maskSecrets = (text: string, secrets: ReadonlyMap<string, string>): string => {
  const entries = [...secrets.entries()].filter(([, value]) => value.length >= 3).sort((a, b) => b[1].length - a[1].length)
  let masked = text
  for (const [name, value] of entries) masked = masked.split(value).join(`{{secret.${name}}}`)
  return masked
}

/** Values for {{random.*}}, from a supplied random number source so tests are deterministic. */
export const makeRandomValues = (random: () => number): ReadonlyMap<string, string> => {
  const token = (length: number) =>
    Array.from({ length }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(random() * 36)]).join("")
  return new Map([
    ["email", `ferrit-${token(10)}@example.com`],
    ["number", String(Math.floor(random() * 900_000) + 100_000)],
    ["text", `ferrit ${token(8)}`],
  ])
}

/** YYYY-MM-DD for a date, in UTC. */
export const isoDay = (date: Date): string => date.toISOString().slice(0, 10)
