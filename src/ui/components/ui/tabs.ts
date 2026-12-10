import * as stylex from "@stylexjs/stylex"
import type { Html } from "@effect/ui/html"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"

// Horizontal page tabs. Each tab is a link to the same page with a different
// `?tab=`, so tabs work with Back/Forward, can be shared, and need no state of
// their own; the page decides what each tab shows.

export interface PageTab {
  readonly id: string
  readonly label: string
  readonly href: string
  /** A small count or status shown after the label, e.g. "3". */
  readonly badge?: string | undefined
}

const styles = stylex.create({
  nav: {
    display: "flex",
    gap: 4,
    overflowX: "auto",
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.border,
    marginBottom: 20,
    scrollbarWidth: "none",
  },
  tab: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
    paddingTop: 10,
    paddingBottom: 10,
    paddingLeft: 12,
    paddingRight: 12,
    marginBottom: -1,
    borderBottomWidth: 2,
    borderBottomStyle: "solid",
    borderBottomColor: "transparent",
    fontSize: 14,
    fontWeight: 500,
    color: { default: tokens.fgMuted, ":hover": tokens.fg },
    textDecoration: "none",
    whiteSpace: "nowrap",
    outlineStyle: "none",
    boxShadow: { default: null, ":focus-visible": `inset 0 0 0 2px ${tokens.accent}` },
    borderRadius: 4,
  },
  active: { color: tokens.fg, fontWeight: 600, borderBottomColor: tokens.accent },
  badge: {
    minWidth: 18,
    paddingLeft: 6,
    paddingRight: 6,
    borderRadius: 999,
    backgroundColor: tokens.bgSubtle,
    color: tokens.fgMuted,
    fontSize: 11,
    fontWeight: 600,
    textAlign: "center",
    fontVariantNumeric: "tabular-nums",
  },
})

export const PageTabs = <M>(h: Html.H<M>, options: {
  /** What the tabs switch between, for screen readers, e.g. "Monitor sections". */
  readonly label: string
  readonly tabs: ReadonlyArray<PageTab>
  readonly active: string
}) =>
  sx(h.nav.attr("aria-label", options.label), styles.nav).children(
    ...options.tabs.map((tab) =>
      sx(
        h.a.key(tab.id).attr("href", tab.href).attr("data-tab", tab.id).attr("aria-current", tab.id === options.active ? "page" : undefined),
        styles.tab,
        tab.id === options.active && styles.active,
      ).children(tab.label, tab.badge === undefined ? null : sx(h.span, styles.badge).children(tab.badge))
    ),
  )
