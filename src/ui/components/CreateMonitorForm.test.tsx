import { describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { CreateMonitorForm, submitCreateMonitorForm, validateCreateMonitorInput } from "./CreateMonitorForm.tsx"

describe("validateCreateMonitorInput", () => {
  it("accepts a valid name/url/interval", () => {
    expect(validateCreateMonitorInput({ name: "Shop", url: "https://shop.example.com", intervalMinutes: 5 })).toEqual({
      ok: true,
      value: { name: "Shop", url: "https://shop.example.com", intervalMinutes: 5 },
    })
  })

  it("rejects blank name and non-http url", () => {
    expect(validateCreateMonitorInput({ name: "  ", url: "https://shop.example.com", intervalMinutes: 5 }).ok).toBe(false)
    const badUrl = validateCreateMonitorInput({ name: "Shop", url: "not-a-url", intervalMinutes: 5 })
    expect(badUrl.ok).toBe(false)
    if (!badUrl.ok) {
      expect(badUrl.field).toBe("url")
    }
  })

  it("rejects unsupported intervals", () => {
    const result = validateCreateMonitorInput({ name: "Shop", url: "https://shop.example.com", intervalMinutes: 7 })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.field).toBe("intervalMinutes")
    }
  })
})

describe("CreateMonitorForm", () => {
  it("renders fields and disables submit while pending", () => {
    const html = renderToStaticMarkup(<CreateMonitorForm pending={true} error={undefined} onSubmit={() => {}} />)
    expect(html).toContain('name="name"')
    expect(html).toContain('name="url"')
    expect(html).toContain('name="intervalMinutes"')
    expect(html).toContain("disabled")
  })

  it("shows server errors to the user", () => {
    const html = renderToStaticMarkup(
      <CreateMonitorForm pending={false} error="URL must be an absolute http(s) URL" onSubmit={() => {}} />,
    )
    expect(html).toContain("URL must be an absolute http(s) URL")
  })

  it("submits trimmed values and blocks invalid input", () => {
    const onSubmit = vi.fn()
    const values = new Map([
      ["name", "  Shop  "],
      ["url", "https://shop.example.com"],
      ["intervalMinutes", "5"],
    ])
    const okResult = submitCreateMonitorForm((name) => values.get(name), onSubmit)
    expect(okResult.ok).toBe(true)
    expect(onSubmit).toHaveBeenCalledWith({ name: "Shop", url: "https://shop.example.com", intervalMinutes: 5 })

    const blocked = vi.fn()
    const bad = submitCreateMonitorForm(() => "", blocked)
    expect(bad.ok).toBe(false)
    expect(blocked).not.toHaveBeenCalled()
  })
})
