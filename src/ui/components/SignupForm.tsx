import * as stylex from "@stylexjs/stylex"
import { Button } from "./ui/button.tsx"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.tsx"
import { fieldStyles } from "./fieldStyles.ts"

export interface SignupFormProps {
  readonly pending: boolean
  readonly error?: string
  readonly onSubmit: (input: { name: string; email: string; password: string }) => void
}

const styles = stylex.create({
  card: {
    marginLeft: "auto",
    marginRight: "auto",
    width: "100%",
    maxWidth: 384,
  },
})

export function SignupForm({ pending, error, onSubmit }: SignupFormProps) {
  return (
    <Card style={styles.card}>
      <CardHeader>
        <CardTitle>Create account</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            onSubmit({
              name: String(data.get("name") ?? ""),
              email: String(data.get("email") ?? ""),
              password: String(data.get("password") ?? ""),
            })
          }}
          {...stylex.props(fieldStyles.form)}
        >
          <label {...stylex.props(fieldStyles.label)}>
            Name
            <input
              name="name"
              type="text"
              required
              autoComplete="name"
              {...stylex.props(fieldStyles.input)}
            />
          </label>
          <label {...stylex.props(fieldStyles.label)}>
            Email
            <input
              name="email"
              type="email"
              required
              autoComplete="email"
              {...stylex.props(fieldStyles.input)}
            />
          </label>
          <label {...stylex.props(fieldStyles.label)}>
            Password
            <input
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              {...stylex.props(fieldStyles.input)}
            />
          </label>
          {error !== undefined ? (
            <p role="alert" {...stylex.props(fieldStyles.error)}>
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create account"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
