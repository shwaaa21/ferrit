import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { SignupForm } from "./SignupForm.tsx"
import { LoginForm } from "./LoginForm.tsx"

describe("SignupForm", () => {
  it("renders accessible fields with labels and a submit", () => {
    const html = renderToStaticMarkup(<SignupForm pending={false} onSubmit={() => {}} />)
    expect(html).toContain("Email")
    expect(html).toContain("Password")
    expect(html).toContain("Create account")
    expect(html).toContain('type="email"')
    expect(html).toContain('type="password"')
  })

  it("shows validation errors and disables submit while pending", () => {
    const idle = renderToStaticMarkup(
      <SignupForm pending={false} error="Password must be at least 8 characters" onSubmit={() => {}} />,
    )
    expect(idle).toContain("Password must be at least 8 characters")
    expect(idle).toContain('role="alert"')

    const pending = renderToStaticMarkup(<SignupForm pending onSubmit={() => {}} />)
    expect(pending).toContain("disabled")
  })

  it("accepts an onSubmit handler", () => {
    const onSubmit = vi.fn()
    renderToStaticMarkup(<SignupForm pending={false} onSubmit={onSubmit} />)
    expect(onSubmit).not.toHaveBeenCalled()
  })
})

describe("LoginForm", () => {
  it("renders accessible fields with labels and a submit", () => {
    const html = renderToStaticMarkup(<LoginForm pending={false} onSubmit={() => {}} />)
    expect(html).toContain("Email")
    expect(html).toContain("Password")
    expect(html).toContain("Log in")
  })

  it("shows generic errors without revealing email existence", () => {
    const html = renderToStaticMarkup(
      <LoginForm pending={false} error="Invalid email or password" onSubmit={() => {}} />,
    )
    expect(html).toContain("Invalid email or password")
    expect(html.toLowerCase()).not.toContain("exist")
  })
})
