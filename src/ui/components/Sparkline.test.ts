import { describe, expect, it } from "vitest"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { HtmlServer } from "@effect/ui/html"
import { Sparkline } from "./Sparkline.ts"

const renderSparkline = async (checks: ReadonlyArray<{ success: boolean }>): Promise<string> => {
  const Wrapper = Html.component({ name: "W", model: Schema.Struct({}), message: Schema.Never })
    .make({ init: () => ({}), update: ($) => $.model, view: (h) => Sparkline(h, checks) })
  const out = await Effect.runPromise(HtmlServer.renderToHtml(Wrapper, {}))
  return out.html
}

describe("Sparkline", () => {
  it("renders one dot per check with up/down accessible labels", async () => {
    const html = await renderSparkline([{ success: true }, { success: true }, { success: false }])
    expect(html).toContain("2 up, 1 down")
  })

  it("renders empty state when there are no checks", async () => {
    expect(await renderSparkline([])).toContain("No checks yet")
  })
})
