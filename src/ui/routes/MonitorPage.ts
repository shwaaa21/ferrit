import * as stylex from "@stylexjs/stylex"
import type { Html } from "@effect/ui/html"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { Card, CardContent } from "../components/ui/card.ts"
import { StatusBadge } from "../components/StatusBadge.ts"
import type { MonitorListState } from "../components/MonitorList.ts"
import type { MonitorViewItem } from "../lib/monitorsView.ts"

const styles = stylex.create({
  body: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, padding: 24 },
  name: { fontSize: 16, fontWeight: 600, color: tokens.fg },
  url: { marginTop: 4, fontSize: 14, fontFamily: tokens.fontMono, color: tokens.fgMuted, wordBreak: "break-all" },
  note: { marginTop: 16, fontSize: 14, color: tokens.fgMuted },
  back: { fontSize: 14, color: tokens.fg },
})

/**
 * The page at `/monitors/:id`. For now it shows the monitor from the team's
 * list; uptime, checks, edit/pause/delete and alerts land with the detail
 * page milestone (roadmap step 4).
 */
export const MonitorPage = <M>(h: Html.H<M>, props: {
  readonly id: string
  readonly monitor: MonitorViewItem | undefined
  readonly state: MonitorListState
  readonly backHref: string
}) => {
  const back = sx(h.a.attr("href", props.backHref), styles.back).children("← All monitors")
  if (props.monitor === undefined) {
    return h.section.children(
      sx(h.p, styles.note).attr("role", props.state === "loading" ? "status" : "alert").children(
        props.state === "loading" ? "Loading monitor…" : "This monitor doesn't exist in the current team.",
      ),
      sx(h.p, styles.note).children(back),
    )
  }
  const { monitor } = props
  return h.section.children(
    Card(h).children(
      CardContent(h, styles.body).children(
        h.div.children(
          sx(h.div, styles.name).children(monitor.name),
          sx(h.div, styles.url).children(monitor.url),
        ),
        StatusBadge(h, monitor.status),
      ),
    ),
    sx(h.p, styles.note).children("Uptime history, recent checks and settings for this monitor are coming next."),
    sx(h.p, styles.note).children(back),
  )
}
