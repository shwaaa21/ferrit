import { describe, expect, it } from "vitest"
import { Option } from "effect"
import { AppRoute } from "./routes.ts"

const tagOf = (url: string) => Option.map(AppRoute.parse(url), (route) => route._tag).pipe(Option.getOrUndefined)

describe("AppRoute", () => {
  it("maps each path to its page", () => {
    expect(tagOf("/")).toBe("Overview")
    expect(tagOf("/monitors")).toBe("Monitors")
    expect(tagOf("/monitors/m1")).toBe("Monitor")
    expect(tagOf("/teams")).toBe("Teams")
    expect(tagOf("/demo")).toBe("Demo")
    expect(tagOf("/login")).toBe("Login")
    expect(tagOf("/signup")).toBe("Signup")
    expect(tagOf("/settings")).toBe("Settings")
    expect(tagOf("/no/such/page")).toBe("NotFound")
  })

  it("reads the monitor id from the path", () => {
    const route = Option.getOrThrow(AppRoute.parse("/monitors/abc-123"))
    expect(route._tag === "Monitor" && route.params.id).toBe("abc-123")
  })

  it("reads the list search with defaults for missing or bad values", () => {
    const route = Option.getOrThrow(AppRoute.parse("/monitors?q=shop&status=down&page=abc"))
    expect(route._tag).toBe("Monitors")
    if (route._tag !== "Monitors") return
    expect(route.search).toEqual({ q: "shop", status: "down", page: 1, kind: "all" })
  })

  it("reads /monitors/new as the new HTTP monitor page, not a monitor called new", () => {
    expect(tagOf("/monitors/new")).toBe("NewMonitor")
    expect(tagOf("/auto-tests/new")).toBe("NewAutoTest")
  })

  it("reads page tabs from the URL, defaulting to the first", () => {
    const monitor = Option.getOrThrow(AppRoute.parse("/monitors/m1?tab=runs&check=c9"))
    expect(monitor._tag === "Monitor" && monitor.search).toEqual({ tab: "runs", check: "c9" })
    const fallback = Option.getOrThrow(AppRoute.parse("/monitors/m1?tab=nonsense"))
    expect(fallback._tag === "Monitor" && fallback.search).toEqual({ tab: "overview" })
    expect(AppRoute.print(AppRoute.Monitor({ params: { id: "m1" }, search: { tab: "overview" } }))).toBe("/monitors/m1")
    expect(AppRoute.print(AppRoute.Settings({ search: { tab: "runner" } }))).toBe("/settings?tab=runner")
  })

  it("leaves defaults out of printed URLs", () => {
    expect(AppRoute.print(AppRoute.Monitors({ search: { status: "all", page: 1 } }))).toBe("/monitors")
    expect(AppRoute.print(AppRoute.Monitors({ search: { q: "shop", status: "up", page: 2 } })))
      .toBe("/monitors?q=shop&status=up&page=2")
  })
})
