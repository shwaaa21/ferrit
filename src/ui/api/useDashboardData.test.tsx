import { describe, expect, it } from "vitest"
import type { ReactNode } from "react"
import { QueryClientProvider } from "@tanstack/react-query"
import { renderToStaticMarkup } from "react-dom/server"
import { createQueryClient } from "../queryClient.ts"
import { useMonitors, useTeamChecks, useTeams } from "./useDashboardData.ts"

const renderWithClient = (node: ReactNode, client = createQueryClient()): string =>
  renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>)

const ProbeTeams = () => {
  const { teams, state } = useTeams()
  return <div>{`${state}:${teams.length}`}</div>
}

const ProbeMonitors = () => {
  const { monitors, state } = useMonitors("t1")
  return <div>{`${state}:${monitors.length}`}</div>
}

describe("useTeams", () => {
  it("starts in loading with no teams (fetch resolves client-side)", () => {
    const html = renderWithClient(<ProbeTeams />)
    expect(html).toContain("loading:0")
  })
})

describe("useMonitors", () => {
  it("starts in loading with no monitors for the given team", () => {
    const html = renderWithClient(<ProbeMonitors />)
    expect(html).toContain("loading:0")
  })

  it("resets to loading when the team changes", () => {
    const First = () => {
      const { state } = useMonitors("t1")
      return <div>{state}</div>
    }
    const Second = () => {
      const { state } = useMonitors("t2")
      return <div>{state}</div>
    }
    expect(renderWithClient(<First />)).toContain("loading")
    expect(renderWithClient(<Second />)).toContain("loading")
  })
})

describe("useTeamChecks", () => {
  it("starts empty before client-side fetch", () => {
    const Probe = () => {
      const { samples } = useTeamChecks([])
      return <div>{`samples:${samples.length}`}</div>
    }
    expect(renderWithClient(<Probe />)).toContain("samples:0")
  })
})

describe("useTeams (TanStack)", () => {
  it("reads seeded teams from the query cache", () => {
    const client = createQueryClient()
    client.setQueryData(["teams"], [{ id: "t1", name: "Alpha" }])
    const Probe = () => {
      const { teams, state } = useTeams()
      return <div>{`${state}:${teams.map((t) => t.name).join(",")}`}</div>
    }
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    )
    expect(html).toContain("success:Alpha")
  })
})

describe("useMonitors (TanStack)", () => {
  it("reads seeded monitors for the team from the query cache", () => {
    const client = createQueryClient()
    client.setQueryData(["monitors", "t1"], [
      { id: "m1", teamId: "t1", name: "Shop", url: "https://shop.example.com", status: "up" },
    ])
    const Probe = () => {
      const { monitors, state } = useMonitors("t1")
      return <div>{`${state}:${monitors.map((m) => m.name).join(",")}`}</div>
    }
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    )
    expect(html).toContain("success:Shop")
  })
})

describe("useTeamChecks (TanStack)", () => {
  it("reads seeded samples from the query cache", () => {
    const client = createQueryClient()
    client.setQueryData(["checks", "m1"], [{ success: true, latencyMs: 42, checkedAt: "2026-09-12T22:00:00.000Z" }])
    const Probe = () => {
      const { samples } = useTeamChecks([
        { id: "m1", teamId: "t1", name: "Shop", url: "https://shop.example.com", status: "up" },
      ])
      return <div>{`samples:${samples.length}:${samples[0]?.latencyMs ?? 0}`}</div>
    }
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    )
    expect(html).toContain("samples:1:42")
  })
})
