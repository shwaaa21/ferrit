import { describe, expect, it } from "vitest"
import { renderToString } from "../testing.ts"
import { AuthPage } from "./AuthPage.ts"
import { LoginForm } from "./LoginForm.ts"
import { SignupForm } from "./SignupForm.ts"
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"

const render = async (child: (h: Html.H<never>) => unknown): Promise<string> => {
  const Wrapper = Html.component({ name: "W", model: Schema.Struct({}), message: Schema.Never })
    .make({ init: () => ({}), update: ($) => $.model, view: (h) => child(h) as never })
  const out = await Effect.runPromise(HtmlServer.renderToHtml(Wrapper, {}))
  return out.html
}

describe("LoginForm", () => {
  it("renders accessible fields with labels and a submit", async () => {
    const html = await render((h) => LoginForm(h, { pending: false, onSubmit: () => null as never }))
    expect(html).toContain("Email")
    expect(html).toContain("Password")
    expect(html).toContain("Log in")
    expect(html).toContain('type="email"')
    expect(html).toContain('type="password"')
  })

  it("shows generic errors without revealing email existence", async () => {
    const html = await render((h) => LoginForm(h, { pending: false, error: "Invalid email or password", onSubmit: () => null as never }))
    expect(html).toContain("Invalid email or password")
    expect(html.toLowerCase()).not.toContain("exist")
  })
})

describe("SignupForm", () => {
  it("renders accessible fields with labels and a submit", async () => {
    const html = await render((h) => SignupForm(h, { pending: false, onSubmit: () => null as never }))
    expect(html).toContain("Email")
    expect(html).toContain("Password")
    expect(html).toContain("Create account")
  })

  it("shows validation errors and disables submit while pending", async () => {
    const idle = await render((h) => SignupForm(h, { pending: false, error: "Password must be at least 8 characters", onSubmit: () => null as never }))
    expect(idle).toContain("Password must be at least 8 characters")
    expect(idle).toContain('role="alert"')
    const pending = await render((h) => SignupForm(h, { pending: true, onSubmit: () => null as never }))
    expect(pending).toContain("disabled")
  })
})

describe("AuthPage", () => {
  it("login view shows brand promise, feature list, login form, switch to signup", async () => {
    const html = await renderToString(AuthPage, {})
    expect(html).toContain("Ferrit")
    expect(html).toContain("Know the minute your site, or a key user flow, breaks.")
    expect(html).toContain("Checks every minute")
    expect(html).toContain("Welcome back")
    expect(html).toContain("Log in")
    expect(html).toContain("Create one")
    expect(html).toContain('type="email"')
  })

  it("renders an account-creation switch affordance", async () => {
    const html = await renderToString(AuthPage, {})
    expect(html).toContain("No account yet?")
  })

  it("opens on the sign-up form when asked, as /signup does", async () => {
    const html = await renderToString(AuthPage, { initialView: "signup" })
    expect(html).toContain("Create your account")
    expect(html).not.toContain("Welcome back")
  })
})
