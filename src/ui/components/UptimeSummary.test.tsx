import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { UptimeSummary } from "./UptimeSummary.tsx"

describe("UptimeSummary", () => {
  it("renders 90% uptime with p50/p95 latencies", () => {
    const html = renderToStaticMarkup(
      <UptimeSummary windowLabel="7d" total={10} uptimePct={90} p50LatencyMs={50} p95LatencyMs={100} />,
    )
    expect(html).toContain("90")
    expect(html).toContain("p50")
    expect(html).toContain("p95")
  })

  it("renders an empty state when there are no checks", () => {
    const html = renderToStaticMarkup(
      <UptimeSummary windowLabel="7d" total={0} uptimePct={0} />,
    )
    expect(html).toContain("No data yet")
  })
})
