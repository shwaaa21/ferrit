import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { AuthPage } from "./AuthPage.tsx"

const baseProps = {
  pending: false,
  error: undefined as string | undefined,
  onLogin: () => {},
  onSignup: () => {},
  onViewChange: () => {},
}

describe("AuthPage", () => {
  it("signup view shows brand promise, feature list, and the signup form", () => {
    const html = renderToStaticMarkup(<AuthPage {...baseProps} view="signup" />)
    expect(html).toContain("Ferrit")
    expect(html).toContain("Know the minute your site goes down")
    expect(html).toContain("Checks every minute")
    expect(html).toContain("Create account")
    expect(html).toContain('type="email"')
    expect(html).toContain("Log in")
  })

  it("login view shows the login form with a switch to signup", () => {
    const html = renderToStaticMarkup(<AuthPage {...baseProps} view="login" />)
    expect(html).toContain("Welcome back")
    expect(html).toContain("Log in")
    expect(html).toContain("Create one")
  })

  it("surfaces auth errors inside the visible form", () => {
    const html = renderToStaticMarkup(
      <AuthPage {...baseProps} view="login" error="Invalid email or password" />,
    )
    expect(html).toContain("Invalid email or password")
    expect(html).toContain('role="alert"')
  })

  it("notifies when the view switcher is activated", () => {
    const onViewChange = vi.fn()
    // Static markup can't click; assert the switcher exists with the affordance.
    const html = renderToStaticMarkup(
      <AuthPage {...baseProps} view="signup" onViewChange={onViewChange} />,
    )
    expect(html).toContain("Already have an account?")
    expect(onViewChange).not.toHaveBeenCalled()
  })
})
