import { assert, describe, expect, it } from "vitest"
import { Story } from "@effect/ui/testing"
import { renderToString } from "../testing.ts"
import { AppNavigation } from "../routes.ts"
import { AuthPage, AuthPageMessage, RefreshSession, SignIn, SignUp } from "./AuthPage.ts"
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

  it("promises to save the playground test when a claim token is present", async () => {
    const html = await renderToString(AuthPage, { initialView: "signup", claimToken: "claim-1" })
    expect(html).toContain("the auto test you just ran is saved to your first monitor")

    const login = await renderToString(AuthPage, { claimToken: "claim-1" })
    expect(login).toContain("the auto test you just ran is saved to your first monitor")
  })

  it("keeps the ordinary sign-up promise without a claim token", async () => {
    const html = await renderToString(AuthPage, { initialView: "signup" })
    expect(html).toContain("Start monitoring in under a minute.")
  })

  const credentials = { name: "Jo", email: "jo@example.com", password: "password123" }
  const story = (name: string, body: () => Effect.Effect<void, never, import("effect").Scope.Scope>) =>
    it(name, () => Effect.runPromise(Effect.scoped(body())))

  story("passes the claim token to sign-up and only refreshes the session once the new monitor is on screen", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AuthPage, { initialView: "signup", claimToken: "claim-1" })
      s.send(AuthPageMessage.SubmittedSignup(credentials))
        .expectExact(SignUp.make({ ...credentials, claimToken: "claim-1" }))
        .resolve(SignUp, AuthPageMessage.SucceededSignUp({ monitorId: "m1" }))
      const toMonitor = AppNavigation.Monitor.push({ params: { id: "m1" } })
      // Navigation comes first: refreshing the session earlier would swap the
      // page out from under the claim.
      s.expectExact(toMonitor).resolve(toMonitor, "navigated")
      s.expectExact(RefreshSession.make()).resolve(RefreshSession, AuthPageMessage.SucceededRefreshSession())
      assert.strictEqual(s.model.error, null)
    }))

  story("sends the visitor back to the playground with the reason when the run can't be kept", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AuthPage, { initialView: "signup", claimToken: "claim-1" })
      s.send(AuthPageMessage.SubmittedSignup(credentials))
        .resolve(SignUp, AuthPageMessage.SucceededSignUp({ keepProblem: "expired" }))
      // The sign-up page is about to be swapped for the app, so the reason has
      // to travel in the URL rather than sit in this page's model.
      const backToDemo = AppNavigation.Demo.push({ search: { kept: "expired" } })
      s.expectExact(backToDemo).resolve(backToDemo, "navigated")
      s.expectExact(RefreshSession.make()).resolve(RefreshSession, AuthPageMessage.SucceededRefreshSession())
    }))

  story("refreshes the session straight after an ordinary sign-up", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AuthPage, { initialView: "signup" })
      s.send(AuthPageMessage.SubmittedSignup(credentials))
        .expectExact(SignUp.make(credentials))
        .resolve(SignUp, AuthPageMessage.SucceededSignUp({}))
      s.expectExact(RefreshSession.make()).resolve(RefreshSession, AuthPageMessage.SucceededRefreshSession())
      assert.strictEqual(s.model.error, null)
    }))

  story("lets a visitor who already has an account keep the run by logging in", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AuthPage, { claimToken: "claim-1" })
      s.send(AuthPageMessage.SubmittedLogin({ email: credentials.email, password: credentials.password }))
        .expectExact(SignIn.make({ email: credentials.email, password: credentials.password, claimToken: "claim-1" }))
        .resolve(SignIn, AuthPageMessage.SucceededSignIn({ monitorId: "m1" }))
      const toMonitor = AppNavigation.Monitor.push({ params: { id: "m1" } })
      s.expectExact(toMonitor).resolve(toMonitor, "navigated")
      s.expectExact(RefreshSession.make()).resolve(RefreshSession, AuthPageMessage.SucceededRefreshSession())
      assert.strictEqual(s.model.error, null)
    }))

  story("logs in without a claim when no run is being kept", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AuthPage, {})
      const signIn = SignIn.make({ email: credentials.email, password: credentials.password })
      s.send(AuthPageMessage.SubmittedLogin({ email: credentials.email, password: credentials.password }))
        .expectExact(signIn)
        .resolve(signIn, AuthPageMessage.SucceededSignIn({}))
      s.expectExact(RefreshSession.make()).resolve(RefreshSession, AuthPageMessage.SucceededRefreshSession())
    }))

  story("opens the overview after an ordinary log-in from /login, so the visitor doesn't land on 'already signed in'", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AuthPage, { openOverviewAfter: true })
      const signIn = SignIn.make({ email: credentials.email, password: credentials.password })
      s.send(AuthPageMessage.SubmittedLogin({ email: credentials.email, password: credentials.password }))
        .resolve(signIn, AuthPageMessage.SucceededSignIn({}))
      const toOverview = AppNavigation.Overview.push()
      s.expectExact(toOverview).resolve(toOverview, "navigated")
      s.expectExact(RefreshSession.make()).resolve(RefreshSession, AuthPageMessage.SucceededRefreshSession())
    }))

  story("opens the overview after an ordinary sign-up from /signup", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AuthPage, { initialView: "signup", openOverviewAfter: true })
      s.send(AuthPageMessage.SubmittedSignup(credentials))
        .resolve(SignUp, AuthPageMessage.SucceededSignUp({}))
      const toOverview = AppNavigation.Overview.push()
      s.expectExact(toOverview).resolve(toOverview, "navigated")
      s.expectExact(RefreshSession.make()).resolve(RefreshSession, AuthPageMessage.SucceededRefreshSession())
    }))
})
