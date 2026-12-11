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

// A segmented control: the tabs sit in a bordered track, and a pill behind
// the selected one slides to the next. The pill is the track's ::after,
// anchored to the selected link with CSS anchor positioning, so it needs no
// script and the browser keeps it lined up through resizes and text scaling.
// It slides only when the user hasn't asked for reduced motion. Browsers
// without anchor positioning give the selected link its own background.
const ACTIVE_ANCHOR = "--ferrit-active-tab"
const SLIDE = "280ms cubic-bezier(0.32, 0.72, 0, 1)"
const NO_ANCHORS = "@supports not (anchor-name: --a)"

const styles = stylex.create({
  nav: {
    position: "relative",
    display: "flex",
    gap: 2,
    width: "fit-content",
    maxWidth: "100%",
    overflowX: "auto",
    paddingTop: 4,
    paddingBottom: 4,
    paddingLeft: 4,
    paddingRight: 4,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    borderRadius: tokens.radius,
    marginBottom: 20,
    "::after": {
      content: { default: "''", [NO_ANCHORS]: "none" },
      position: "absolute",
      positionAnchor: ACTIVE_ANCHOR,
      top: "anchor(top)",
      bottom: "anchor(bottom)",
      left: "anchor(left)",
      right: "anchor(right)",
      borderRadius: tokens.radiusSm,
      backgroundColor: tokens.border,
      zIndex: 0,
      pointerEvents: "none",
      transition: { default: null, "@media (prefers-reduced-motion: no-preference)": `left ${SLIDE}, right ${SLIDE}` },
    },
  },
  tab: {
    position: "relative",
    zIndex: 1,
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
    paddingTop: 6,
    paddingBottom: 6,
    paddingLeft: 12,
    paddingRight: 12,
    borderRadius: tokens.radiusSm,
    fontSize: "0.875rem",
    fontWeight: 500,
    color: { default: tokens.fgMuted, ":hover": tokens.fg },
    textDecoration: "none",
    whiteSpace: "nowrap",
    transitionProperty: "color",
    transitionDuration: "160ms",
    // An outline, not a box-shadow, so focus still shows in forced-colour modes.
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 2,
    outlineColor: tokens.accent,
    outlineOffset: -2,
  },
  // Same size and weight as the others, so choosing a tab never shifts the row.
  active: {
    color: tokens.fg,
    anchorName: ACTIVE_ANCHOR,
    backgroundColor: { default: null, [NO_ANCHORS]: tokens.border },
  },
  badge: {
    minWidth: 18,
    paddingLeft: 6,
    paddingRight: 6,
    borderRadius: 999,
    backgroundColor: tokens.bgSubtle,
    color: tokens.fgMuted,
    fontSize: "0.6875rem",
    fontWeight: 600,
    textAlign: "center",
    fontVariantNumeric: "tabular-nums",
  },
  badgeActive: { backgroundColor: tokens.accentSolid, color: tokens.accentFg },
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
      ).children(tab.label, tab.badge === undefined ? null : sx(h.span, styles.badge, tab.id === options.active && styles.badgeActive).children(tab.badge))
    ),
  )
