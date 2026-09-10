export interface SparklineCheck {
  readonly success: boolean
}

export function Sparkline({ checks }: { readonly checks: ReadonlyArray<SparklineCheck> }) {
  const windowed = checks.slice(-50)
  if (windowed.length === 0) {
    return <p className="text-sm text-muted-foreground">No checks yet</p>
  }
  const up = windowed.filter((c) => c.success).length
  const down = windowed.length - up
  return (
    <div role="img" aria-label={`${up} up, ${down} down of last ${windowed.length} checks`}>
      <div className="flex items-end gap-0.5" aria-hidden="true">
        {windowed.map((c, i) => (
          <span
            key={i}
            data-state={c.success ? "up" : "down"}
            className={c.success ? "h-4 w-1 rounded-sm bg-emerald-500" : "h-4 w-1 rounded-sm bg-red-500"}
          />
        ))}
      </div>
    </div>
  )
}
