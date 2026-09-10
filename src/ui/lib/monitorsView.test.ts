import { describe, expect, it } from "vitest"
import { paginateMonitors, queryMonitors } from "./monitorsView.ts"
import type { MonitorViewItem } from "./monitorsView.ts"

const item = (id: string, name: string, url: string, status: MonitorViewItem["status"]): MonitorViewItem => ({
  id,
  name,
  url,
  status,
})

const FIXTURE: ReadonlyArray<MonitorViewItem> = [
  item("1", "Shop EU", "https://shop.example.com", "down"),
  item("2", "API prod", "https://api.example.com/health", "up"),
  item("3", "Docs", "https://docs.example.com", "paused"),
  item("4", "Marketing", "https://example.com", "up"),
]

describe("queryMonitors", () => {
  it("filters monitors by status", () => {
    const result = queryMonitors(FIXTURE, { status: "up", query: "", sortBy: "name", page: 1, pageSize: 10 })
    expect(result.items.map((m) => m.id).sort()).toEqual(["2", "4"])
    expect(result.total).toBe(2)
  })

  it("searches by name or url case-insensitively", () => {
    const byName = queryMonitors(FIXTURE, { status: "all", query: "shop", sortBy: "name", page: 1, pageSize: 10 })
    expect(byName.items.map((m) => m.id)).toEqual(["1"])
    const byUrl = queryMonitors(FIXTURE, { status: "all", query: "API.EXAMPLE", sortBy: "name", page: 1, pageSize: 10 })
    expect(byUrl.items.map((m) => m.id)).toEqual(["2"])
  })

  it("sorts by name ascending", () => {
    const result = queryMonitors(FIXTURE, { status: "all", query: "", sortBy: "name", page: 1, pageSize: 10 })
    expect(result.items.map((m) => m.name)).toEqual(["API prod", "Docs", "Marketing", "Shop EU"])
  })

  it("paginates beyond 10 monitors", () => {
    const many = Array.from({ length: 12 }, (_, i) => item(String(i), `Site ${String(i).padStart(2, "0")}`, `https://site${i}.example.com`, "up"))
    const page2 = paginateMonitors(many, 2, 10)
    expect(page2.items).toHaveLength(2)
    expect(page2.total).toBe(12)
    expect(page2.totalPages).toBe(2)
  })
})
