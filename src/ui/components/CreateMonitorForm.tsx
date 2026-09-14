import * as stylex from "@stylexjs/stylex"
import { Button } from "./ui/button.tsx"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.tsx"
import { fieldStyles } from "./fieldStyles.ts"

export const VALID_INTERVALS: ReadonlyArray<number> = [1, 5, 15, 30, 60]

export interface CreateMonitorFormValue {
  readonly name: string
  readonly url: string
  readonly intervalMinutes: number
}

export type CreateMonitorValidation =
  | { readonly ok: true; readonly value: CreateMonitorFormValue }
  | { readonly ok: false; readonly field: "name" | "url" | "intervalMinutes"; readonly message: string }

export const validateCreateMonitorInput = (input: {
  readonly name: string
  readonly url: string
  readonly intervalMinutes: number
}): CreateMonitorValidation => {
  const name = input.name.trim()
  if (name.length === 0 || name.length > 80) {
    return { ok: false, field: "name", message: "Monitor name must be 1-80 characters" }
  }
  const url = input.url.trim()
  if (!/^https?:\/\/.+/.test(url)) {
    return { ok: false, field: "url", message: "URL must be an absolute http(s) URL" }
  }
  try {
    const parsed = new URL(url)
    if (parsed.username !== "" || parsed.password !== "") {
      return { ok: false, field: "url", message: "URL must not contain credentials" }
    }
  } catch {
    return { ok: false, field: "url", message: "URL must be an absolute http(s) URL" }
  }
  if (!VALID_INTERVALS.includes(input.intervalMinutes)) {
    return { ok: false, field: "intervalMinutes", message: "intervalMinutes must be one of 1, 5, 15, 30, 60" }
  }
  return { ok: true, value: { name, url, intervalMinutes: input.intervalMinutes } }
}

export const submitCreateMonitorForm = (
  get: (name: string) => unknown,
  onSubmit: (input: CreateMonitorFormValue) => void,
): CreateMonitorValidation => {
  const parsed = validateCreateMonitorInput({
    name: String(get("name") ?? ""),
    url: String(get("url") ?? ""),
    intervalMinutes: Number(get("intervalMinutes") ?? Number.NaN),
  })
  if (parsed.ok) {
    onSubmit(parsed.value)
  }
  return parsed
}

export interface CreateMonitorFormProps {
  readonly pending: boolean
  readonly error?: string | undefined
  readonly onSubmit: (input: CreateMonitorFormValue) => void
}

const styles = stylex.create({
  card: {
    width: "100%",
  },
})

export function CreateMonitorForm({ pending, error, onSubmit }: CreateMonitorFormProps) {
  return (
    <Card style={styles.card}>
      <CardHeader>
        <CardTitle>Create monitor</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            submitCreateMonitorForm((name) => data.get(name), onSubmit)
          }}
          {...stylex.props(fieldStyles.form)}
        >
          <label {...stylex.props(fieldStyles.label)}>
            Name
            <input
              name="name"
              type="text"
              required
              maxLength={80}
              placeholder="Shop"
              {...stylex.props(fieldStyles.input)}
            />
          </label>
          <label {...stylex.props(fieldStyles.label)}>
            URL
            <input
              name="url"
              type="url"
              required
              placeholder="https://shop.example.com"
              {...stylex.props(fieldStyles.input, fieldStyles.inputMono)}
            />
          </label>
          <label {...stylex.props(fieldStyles.label)}>
            Check every
            <select
              name="intervalMinutes"
              defaultValue="5"
              {...stylex.props(fieldStyles.select)}
            >
              {VALID_INTERVALS.map((minutes) => (
                <option key={minutes} value={minutes}>
                  {minutes} min
                </option>
              ))}
            </select>
          </label>
          {error !== undefined ? (
            <p role="alert" {...stylex.props(fieldStyles.error)}>
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create monitor"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
