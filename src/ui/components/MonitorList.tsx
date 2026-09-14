import * as stylex from "@stylexjs/stylex"
import { StatusBadge } from "./StatusBadge.tsx"
import { Card, CardContent } from "./ui/card.tsx"
import { Button } from "./ui/button.tsx"
import { tokens } from "../tokens.stylex.ts"
import type { MonitorStatus, MonitorViewItem } from "../lib/monitorsView.ts"

export type MonitorListState = "loading" | "error" | "success"

export interface MonitorListProps {
  readonly state: MonitorListState
  readonly monitors: ReadonlyArray<MonitorViewItem>
  readonly statusFilter?: MonitorStatus | "all"
  readonly errorMessage?: string
  readonly onRetry: () => void
}

const pulse = stylex.keyframes({
  "0%": { opacity: 1 },
  "50%": { opacity: 0.4 },
  "100%": { opacity: 1 },
})

const styles = stylex.create({
  srOnly: {
    position: "absolute",
    width: 1,
    height: 1,
    padding: 0,
    margin: -1,
    overflow: "hidden",
    clip: "rect(0, 0, 0, 0)",
    whiteSpace: "nowrap",
    borderWidth: 0,
  },
  skeletonBars: {
    display: "flex",
    flexDirection: "column",
    gap: 12,
    animationName: pulse,
    animationDuration: "1.5s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
  skeletonBar: {
    height: 16,
    borderRadius: 4,
    backgroundColor: tokens.bgSubtle,
  },
  skeletonBarShort: {
    width: "33%",
  },
  errorBody: {
    display: "flex",
    alignItems: "flex-start",
    gap: 12,
    padding: 24,
  },
  errorMain: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "0%",
    minWidth: 0,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: 500,
    color: tokens.fg,
  },
  errorMessage: {
    fontSize: 14,
    color: tokens.fgMuted,
  },
  emptyCard: {
    borderStyle: "dashed",
  },
  emptyBody: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 12,
    padding: 40,
    textAlign: "center",
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: 500,
    color: tokens.fg,
  },
  emptyHint: {
    maxWidth: 384,
    fontSize: 14,
    color: tokens.fgMuted,
  },
  listCard: {
    overflow: "hidden",
    padding: 0,
  },
  list: {
    margin: 0,
    padding: 0,
    listStyle: "none",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    paddingLeft: 24,
    paddingRight: 24,
    paddingTop: 12,
    paddingBottom: 12,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.border,
    ":first-child": {
      borderTopWidth: 0,
    },
  },
  rowMain: {
    minWidth: 0,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "0%",
  },
  rowName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: 14,
    fontWeight: 500,
    color: tokens.fg,
  },
  rowUrl: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontFamily: tokens.fontMono,
    fontSize: 12,
    color: tokens.fgMuted,
  },
})

export function MonitorList({
  state,
  monitors,
  statusFilter = "all",
  errorMessage,
  onRetry,
}: MonitorListProps) {
  if (state === "loading") {
    return (
      <div aria-busy="true" aria-label="Loading monitors">
        <p {...stylex.props(styles.srOnly)}>Loading monitors</p>
        <Card aria-hidden="true">
          <CardContent>
            <div {...stylex.props(styles.skeletonBars)}>
              <div {...stylex.props(styles.skeletonBar, styles.skeletonBarShort)} />
              <div {...stylex.props(styles.skeletonBar)} />
              <div {...stylex.props(styles.skeletonBar)} />
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (state === "error") {
    return (
      <Card role="alert">
        <CardContent style={styles.errorBody}>
          <div {...stylex.props(styles.errorMain)}>
            <div {...stylex.props(styles.errorTitle)}>Failed to load monitors</div>
            {errorMessage !== undefined ? (
              <div {...stylex.props(styles.errorMessage)}>{errorMessage}</div>
            ) : null}
          </div>
          <Button size="sm" variant="outline" onClick={onRetry}>
            Retry
          </Button>
        </CardContent>
      </Card>
    )
  }

  const visible = statusFilter === "all" ? monitors : monitors.filter((m) => m.status === statusFilter)

  if (visible.length === 0) {
    return (
      <Card style={styles.emptyCard}>
        <CardContent style={styles.emptyBody}>
          <div {...stylex.props(styles.emptyTitle)}>No monitors yet</div>
          <div {...stylex.props(styles.emptyHint)}>
            Create your first monitor to start tracking uptime.
          </div>
          <Button>Create monitor</Button>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card style={styles.listCard}>
      <ul {...stylex.props(styles.list)}>
        {visible.map((m) => (
          <li key={m.id} {...stylex.props(styles.row)}>
            <div {...stylex.props(styles.rowMain)}>
              <div {...stylex.props(styles.rowName)}>{m.name}</div>
              <div {...stylex.props(styles.rowUrl)}>{m.url}</div>
            </div>
            <StatusBadge status={m.status} />
          </li>
        ))}
      </ul>
    </Card>
  )
}
