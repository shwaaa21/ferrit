import { describe, expect, it } from "vitest"
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { UptimeSummary, type UptimeSummaryProps } from "./UptimeSummary.ts"

const render = async (props: UptimeSummaryProps): Promise<string> => {
  const Wrapper = Html.component({ name: "W", model: Schema.Struct({}), message: Schema.Never })
    .make({ init: () => ({}), update: ($) => $.model, view: (h) => UptimeSummary(h, props) })
  const out = await Effect.runPromise(HtmlServer.renderToHtml(Wrapper, {}))
  return out.html
}

describe("UptimeSummary", () => {
  it("renders 90% uptime with p50/p95 latencies", async () => {
    const html = await render({ windowLabel: "7d", total: 10, uptimePct: 90, p50LatencyMs: 50, p95LatencyMs: 100 })
    expect(html).toContain("90")
    expect(html).toContain("p50")
    expect(html).toContain("p95")
  })

  it("renders an empty state when there are no checks", async () => {
    expect(await render({ windowLabel: "7d", total: 0, uptimePct: 0 })).toContain("No data yet")
  })
})
