import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { MonitorList } from "./MonitorList.tsx"
import type { MonitorViewItem } from "../lib/monitorsView.ts"

const item = (id: string, name: string, status: MonitorViewItem["status"]): MonitorViewItem => ({
  id,
  name,
  url: `https://${id}.example.com`,
  status,
})

describe("MonitorList", () => {
  it("shows empty state when no monitors", () => {
    const html = renderToStaticMarkup(
      <MonitorList state="success" monitors={[]} onRetry={() => {}} />,
    )
    expect(html).toContain("Create your first monitor")
  })

  it("shows skeleton while loading monitors", () => {
    const html = renderToStaticMarkup(
      <MonitorList state="loading" monitors={[]} onRetry={() => {}} />,
    )
    expect(html).toContain("aria-busy=\"true\"")
    expect(html).toContain("Loading monitors")
  })

  it("shows error alert when list fails with RepositoryError", () => {
    const html = renderToStaticMarkup(
      <MonitorList
        state="error"
        monitors={[]}
        errorMessage="RepositoryError"
        onRetry={() => {}}
      />,
    )
    expect(html).toContain("Failed to load monitors")
    expect(html).toContain("RepositoryError")
    expect(html).toContain("Retry")
  })

  it("filters monitors by status", () => {
    const monitors = [item("1", "Down site", "down"), item("2", "Up site", "up")]
    const html = renderToStaticMarkup(
      <MonitorList state="success" monitors={monitors} statusFilter="down" onRetry={() => {}} />,
    )
    expect(html).toContain("Down site")
    expect(html).not.toContain("Up site")
  })

  it("shows retry affordance even without a typed message", () => {
    const html = renderToStaticMarkup(
      <MonitorList state="error" monitors={[]} onRetry={() => {}} />,
    )
    expect(html).toContain("Retry")
    expect(html).toContain('role="alert"')
  })
})
