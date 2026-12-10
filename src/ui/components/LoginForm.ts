import type { Html } from "@effect/ui/html"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { fieldStyles } from "./fieldStyles.ts"
import { Card, CardContent, CardHeader, CardTitle } from "./ui/card.ts"
import { Button } from "./ui/button.ts"

export interface LoginInput {
  readonly email: string
  readonly password: string
}

export interface LoginFormOptions<M> {
  readonly pending: boolean
  readonly error?: string | undefined
  readonly onSubmit: (input: LoginInput) => M
}

const styles = stylex.create({
  card: { marginLeft: "auto", marginRight: "auto", width: "100%", maxWidth: 384 },
})

export const LoginForm = <M>(h: Html.H<M>, options: LoginFormOptions<M>) => {
  const { pending, error, onSubmit } = options
  return Card(h, styles.card).children(
    CardHeader(h).children(CardTitle(h).children("Log in")),
    CardContent(h).children(
      sx(
        h.form.attr("novalidate", "true").on("submit", (payload) =>
          onSubmit({ email: payload.fields["email"] ?? "", password: payload.fields["password"] ?? "" })),
        fieldStyles.form,
      ).children(
        sx(h.label, fieldStyles.label).children(
          "Email",
          sx(h.input.attr("name", "email").attr("type", "email").attr("required", "").attr("autocomplete", "username").attr("spellcheck", "false"), fieldStyles.input),
        ),
        sx(h.label, fieldStyles.label).children(
          "Password",
          sx(h.input.attr("name", "password").attr("type", "password").attr("required", "").attr("autocomplete", "current-password"), fieldStyles.input),
        ),
        error !== undefined ? sx(h.p.attr("role", "alert"), fieldStyles.error).children(error) : null,
        Button(h, { type: "submit", disabled: pending }).children(pending ? "Logging in…" : "Log in"),
      ),
    ),
  )
}
