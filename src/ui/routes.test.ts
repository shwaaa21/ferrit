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

  it("carries a playground claim on the sign-up and log-in pages", () => {
    expect(AppRoute.parse("/login?claim=c1")).toStrictEqual(
      Option.some(AppRoute.Login({ search: { claim: "c1" } })),
    )
    expect(AppRoute.Login({ search: {} })).toStrictEqual(AppRoute.Login())
    const kept = Option.getOrThrow(AppRoute.parse("/signup?claim=c1"))
    expect(kept._tag === "Signup" && kept.search).toEqual({ claim: "c1" })
  })

  it("brings a visitor back to the playground with why their run wasn't kept", () => {
    expect(AppRoute.Demo()).toStrictEqual(AppRoute.Demo({ search: {} }))
    expect(AppRoute.print(AppRoute.Demo({ search: { kept: "expired" } }))).toBe("/demo?kept=expired")
    const bad = Option.getOrThrow(AppRoute.parse("/demo?kept=nonsense"))
    expect(bad._tag === "Demo" && bad.search.kept).toBeUndefined()
  })
})
