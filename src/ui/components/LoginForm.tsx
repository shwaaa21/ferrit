import * as stylex from "@stylexjs/stylex"
import { Button } from "./ui/button.tsx"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.tsx"
import { fieldStyles } from "./fieldStyles.ts"

export interface LoginFormProps {
  readonly pending: boolean
  readonly error?: string
  readonly onSubmit: (input: { email: string; password: string }) => void
}

const styles = stylex.create({
  card: {
    marginLeft: "auto",
    marginRight: "auto",
    width: "100%",
    maxWidth: 384,
  },
})

export function LoginForm({ pending, error, onSubmit }: LoginFormProps) {
  return (
    <Card style={styles.card}>
      <CardHeader>
        <CardTitle>Log in</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            onSubmit({
              email: String(data.get("email") ?? ""),
              password: String(data.get("password") ?? ""),
            })
          }}
          {...stylex.props(fieldStyles.form)}
        >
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
              autoComplete="current-password"
              {...stylex.props(fieldStyles.input)}
            />
          </label>
          {error !== undefined ? (
            <p role="alert" {...stylex.props(fieldStyles.error)}>
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? "Logging in…" : "Log in"}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
