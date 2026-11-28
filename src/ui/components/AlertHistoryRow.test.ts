import { describe, expect, it } from "vitest"
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { formatAlertTime } from "../../lib/formatAlertTime.ts"
import { AlertHistoryRow, type AlertHistoryRowProps } from "./AlertHistoryRow.ts"

const render = async (props: AlertHistoryRowProps): Promise<string> => {
  const Wrapper = Html.component({ name: "W", model: Schema.Struct({}), message: Schema.Never })
    .make({ init: () => ({}), update: ($) => $.model, view: (h) => h.ul.children(AlertHistoryRow(h, props)) })
  const out = await Effect.runPromise(HtmlServer.renderToHtml(Wrapper, {}))
  return out.html
}

describe("AlertHistoryRow", () => {
  it("renders a sent down alert with kind, recipient, status and sent time", async () => {
    const html = await render({ kind: "down", status: "sent", recipient: "ops@example.com", sentAt: "2026-02-01T00:10:00.000Z" })
    expect(html).toContain("Down")
    expect(html).toContain("ops@example.com")
    expect(html).toContain("Sent")
    expect(html).toContain("<time")
    expect(html).toContain('datetime="2026-02-01T00:10:00.000Z"')
    expect(html).toContain(formatAlertTime("2026-02-01T00:10:00.000Z"))
  })

  it("renders a recovery row after the monitor comes back up", async () => {
    const html = await render({ kind: "recovery", status: "sent", recipient: "ops@example.com", sentAt: "2026-02-01T03:00:00.000Z" })
    expect(html).toContain("Recovery")
    expect(html).toContain("Sent")
  })

  it("labels throttled and failed deliveries without claiming they were sent", async () => {
    const throttled = await render({ kind: "down", status: "throttled", recipient: "ops@example.com", sentAt: "2026-02-01T00:10:00.000Z" })
    expect(throttled).toContain("Throttled")
    expect(throttled).not.toContain("Sent")
    const failed = await render({ kind: "down", status: "failed", recipient: "ops@example.com", sentAt: "2026-02-01T00:10:00.000Z" })
    expect(failed).toContain("Failed")
    expect(failed).not.toContain("Sent")
  })
})
