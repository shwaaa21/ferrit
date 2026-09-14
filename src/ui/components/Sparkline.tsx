import * as stylex from "@stylexjs/stylex"
import { tokens } from "../tokens.stylex.ts"

export interface SparklineCheck {
  readonly success: boolean
}

const styles = stylex.create({
  empty: {
    fontSize: 14,
    color: tokens.fgMuted,
    margin: 0,
  },
  bars: {
    display: "flex",
    alignItems: "flex-end",
    gap: 2,
  },
  bar: {
    height: 16,
    width: 4,
    borderRadius: 2,
  },
  barUp: {
    backgroundColor: tokens.statusUp,
  },
  barDown: {
    backgroundColor: tokens.statusDown,
  },
})

export function Sparkline({ checks }: { readonly checks: ReadonlyArray<SparklineCheck> }) {
  const windowed = checks.slice(-50)
  if (windowed.length === 0) {
    return <p {...stylex.props(styles.empty)}>No checks yet</p>
  }
  const up = windowed.filter((c) => c.success).length
  const down = windowed.length - up
  return (
    <div role="img" aria-label={`${up} up, ${down} down of last ${windowed.length} checks`}>
      <div {...stylex.props(styles.bars)} aria-hidden="true">
        {windowed.map((c, i) => (
          <span
            key={i}
            data-state={c.success ? "up" : "down"}
            {...stylex.props(styles.bar, c.success ? styles.barUp : styles.barDown)}
          />
        ))}
      </div>
    </div>
  )
}
