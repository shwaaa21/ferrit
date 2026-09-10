import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { formatAlertTime } from "../../lib/formatAlertTime.ts"
import { AlertHistoryRow } from "./AlertHistoryRow.tsx"

describe("AlertHistoryRow", () => {
  it("renders a sent down alert with kind, recipient, status and sent time", () => {
    const html = renderToStaticMarkup(
      <AlertHistoryRow
        kind="down"
        status="sent"
        recipient="ops@example.com"
        sentAt="2026-02-01T00:10:00.000Z"
      />,
    )
    expect(html).toContain("Down")
    expect(html).toContain("ops@example.com")
    expect(html).toContain("Sent")
    expect(html).toContain(`<time`)
    expect(html).toContain(`dateTime="2026-02-01T00:10:00.000Z"`)
    expect(html).toContain(formatAlertTime("2026-02-01T00:10:00.000Z"))
  })

  it("renders a recovery row after the monitor comes back up", () => {
    const html = renderToStaticMarkup(
      <AlertHistoryRow
        kind="recovery"
        status="sent"
        recipient="ops@example.com"
        sentAt="2026-02-01T03:00:00.000Z"
      />,
    )
    expect(html).toContain("Recovery")
    expect(html).toContain("Sent")
  })

  it("labels throttled and failed deliveries without claiming they were sent", () => {
    const throttled = renderToStaticMarkup(
      <AlertHistoryRow kind="down" status="throttled" recipient="ops@example.com" sentAt="2026-02-01T00:10:00.000Z" />,
    )
    expect(throttled).toContain("Throttled")
    expect(throttled).not.toContain("Sent")

    const failed = renderToStaticMarkup(
      <AlertHistoryRow kind="down" status="failed" recipient="ops@example.com" sentAt="2026-02-01T00:10:00.000Z" />,
    )
    expect(failed).toContain("Failed")
    expect(failed).not.toContain("Sent")
  })
})