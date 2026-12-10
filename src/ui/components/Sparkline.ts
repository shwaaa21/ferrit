import type { Html } from "@effect/ui/html"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"

export interface SparklineCheck {
  readonly success: boolean
}

const styles = stylex.create({
  empty: { fontSize: "0.875rem", color: tokens.fgMuted, margin: 0 },
  bars: { display: "flex", alignItems: "flex-end", gap: 2 },
  bar: { height: 16, width: 4, borderRadius: 2, forcedColorAdjust: "none" },
  barUp: { backgroundColor: tokens.statusUp },
  barDown: { backgroundColor: tokens.statusDown },
})

export const Sparkline = <M>(h: Html.H<M>, checks: ReadonlyArray<SparklineCheck>) => {
  const windowed = checks.slice(-50)
  if (windowed.length === 0) {
    return sx(h.p, styles.empty).children("No checks yet")
  }
  const up = windowed.filter((c) => c.success).length
  const down = windowed.length - up
  return sx(h.div, null)
    .attr("role", "img")
    .attr("aria-label", `${up} up, ${down} down of last ${windowed.length} checks`)
    .children(
      sx(h.div, styles.bars).attr("aria-hidden", "true").children(
        ...windowed.map((c, i) =>
          sx(h.span.key(String(i)), styles.bar, c.success ? styles.barUp : styles.barDown)
            .attr("data-state", c.success ? "up" : "down")
        ),
      ),
    )
}
