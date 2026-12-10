import { Html } from "@effect/ui/html"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { Card, CardContent } from "./ui/card.ts"
import { Button, ButtonLink } from "./ui/button.ts"
import { StatusBadge } from "./StatusBadge.ts"
import { Badge } from "./ui/badge.ts"
import type { MonitorStatus, MonitorViewItem } from "../lib/monitorsView.ts"

export type MonitorListState = "loading" | "error" | "success"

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
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    borderWidth: 0,
  },
  skeletonBars: {
    display: "flex",
    flexDirection: "column",
    gap: 12,
    animationName: { default: null, "@media (prefers-reduced-motion: no-preference)": pulse },
    animationDuration: "1.5s",
    animationTimingFunction: "ease-in-out",
    animationIterationCount: "infinite",
  },
  skeletonBar: { height: 16, borderRadius: 4, backgroundColor: tokens.bgSubtle },
  skeletonBarShort: { width: "33%" },
  // Padding per side: CardContent sets each side, and in StyleX those
  // longhands win over a `padding` shorthand passed on top.
  errorBody: { display: "flex", alignItems: "flex-start", gap: 12, paddingTop: 24, paddingBottom: 24, paddingLeft: 24, paddingRight: 24 },
  errorMain: { flexGrow: 1, flexShrink: 1, flexBasis: "0%", minWidth: 0 },
  errorTitle: { fontSize: "0.875rem", fontWeight: 500, color: tokens.fg },
  errorMessage: { fontSize: "0.875rem", color: tokens.fgMuted },
  emptyCard: { borderStyle: "dashed" },
  emptyBody: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 12,
    paddingTop: 40,
    paddingBottom: 40,
    paddingLeft: 24,
    paddingRight: 24,
    textAlign: "center",
  },
  emptyTitle: { fontSize: "0.875rem", fontWeight: 500, color: tokens.fg },
  emptyHint: { maxWidth: 384, fontSize: "0.875rem", color: tokens.fgMuted },
  emptyActions: { display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 4 },
  listCard: { overflow: "hidden", padding: 0 },
  list: { margin: 0, padding: 0, listStyle: "none" },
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
    ":first-child": { borderTopWidth: 0 },
  },
  rowLink: { display: "block", textDecoration: { default: "none", ":hover": "underline" } },
  rowMain: { minWidth: 0, flexGrow: 1, flexShrink: 1, flexBasis: "0%" },
  rowName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: "0.875rem",
    fontWeight: 500,
    color: tokens.fg,
  },
  rowUrl: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontFamily: tokens.fontMono,
    fontSize: "0.75rem",
    color: tokens.fgMuted,
  },
})

export interface MonitorListProps {
  readonly state: MonitorListState
  readonly monitors: ReadonlyArray<MonitorViewItem>
  readonly statusFilter?: MonitorStatus | "all" | undefined
  readonly errorMessage?: string | undefined
  /** What to say when nothing is listed; the default suits a team with no monitors. */
  readonly empty?: MonitorListEmpty | undefined
}

export interface MonitorListEmpty {
  readonly title: string
  readonly hint: string
  /** Links to create a monitor, the first one primary. */
  readonly actions?: ReadonlyArray<{ readonly label: string; readonly href: string }> | undefined
}

const DEFAULT_EMPTY: MonitorListEmpty = {
  title: "No monitors yet",
  hint: "Create your first monitor to start tracking uptime.",
}

/**
 * Stateless list renderer. Retry is a `RetriedMonitorList` event when wired
 * through the `MonitorList` component; here exposed as a pure view helper.
 */
export const MonitorList = <M>(
  h: Html.H<M>,
  props: MonitorListProps & {
    readonly onRetry?: (() => M) | undefined
    /** When given, each monitor's name links to this URL. */
    readonly hrefFor?: ((id: string) => string) | undefined
  },
) => {
  const { state, monitors, statusFilter = "all", errorMessage, onRetry, hrefFor, empty = DEFAULT_EMPTY } = props

  if (state === "loading") {
    return sx(h.div, null).attr("aria-busy", "true").attr("aria-label", "Loading monitors").children(
      sx(h.p.attr("role", "status"), styles.srOnly).children("Loading monitors"),
      Card(h).attr("aria-hidden", "true").children(
        CardContent(h).children(
          sx(h.div, styles.skeletonBars).children(
            sx(h.div, styles.skeletonBar, styles.skeletonBarShort),
            sx(h.div, styles.skeletonBar),
            sx(h.div, styles.skeletonBar),
          ),
        ),
      ),
    )
  }

  if (state === "error") {
    return Card(h).attr("role", "alert").children(
      CardContent(h, styles.errorBody).children(
        sx(h.div, styles.errorMain).children(
          sx(h.div, styles.errorTitle).children("Failed to load monitors"),
          errorMessage !== undefined ? sx(h.div, styles.errorMessage).children(errorMessage) : null,
        ),
        Button(h, { size: "sm", variant: "outline" })
          .on("click", () => onRetry?.())
          .children("Retry"),
      ),
    )
  }

  const visible = statusFilter === "all" ? monitors : monitors.filter((m) => m.status === statusFilter)

  if (visible.length === 0) {
    return Card(h, styles.emptyCard).children(
      CardContent(h, styles.emptyBody).children(
        sx(h.div, styles.emptyTitle).children(empty.title),
        sx(h.div, styles.emptyHint).children(empty.hint),
        (empty.actions ?? []).length === 0 ? null : sx(h.div, styles.emptyActions).children(
          ...(empty.actions ?? []).map((action, index) =>
            ButtonLink(h, { href: action.href, variant: index === 0 ? "default" : "outline" }).key(action.href).children(action.label)
          ),
        ),
      ),
    )
  }

  return Card(h, styles.listCard).children(
    sx(h.ul, styles.list).children(
      ...visible.map((m) =>
        sx(h.li.key(m.id), styles.row).children(
          sx(h.div, styles.rowMain).children(
            hrefFor === undefined
              ? sx(h.div, styles.rowName).children(m.name)
              : sx(h.a.attr("href", hrefFor(m.id)), styles.rowName, styles.rowLink).children(m.name),
            sx(h.div, styles.rowUrl).children(m.url),
          ),
          m.kind === "auto_test" ? Badge(h, "outline").children("Auto test") : null,
          StatusBadge(h, m.status),
        )
      ),
    ),
  )
}
