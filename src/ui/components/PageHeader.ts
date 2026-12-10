import * as stylex from "@stylexjs/stylex"
import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { fieldStyles } from "./fieldStyles.ts"
import { Icon } from "./icons.ts"

const styles = stylex.create({
  header: { display: "flex", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between", gap: 16, marginBottom: 28 },
  crumbs: { display: "flex", alignItems: "center", gap: 4, margin: 0, padding: 0, listStyle: "none", fontSize: "0.8125rem", color: tokens.fgMuted },
  crumb: { display: "flex", alignItems: "center", gap: 4 },
  title: { margin: 0, marginTop: 4, fontSize: "1.5rem", fontWeight: 700, letterSpacing: "-0.02em", color: tokens.fg },
  actions: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, flexGrow: 1, justifyContent: "flex-end", maxWidth: 720 },
  search: { position: "relative", flexGrow: 1, flexShrink: 1, minWidth: 200, maxWidth: 320 },
  searchIcon: { position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", display: "flex", color: tokens.fgMuted, pointerEvents: "none" },
  searchInput: { width: "100%", paddingLeft: 36, "::placeholder": { color: tokens.fgMuted } },
})

/** Page title with its section breadcrumb, and optional actions on the right. */
export const PageHeader = <M, C extends View.Children<M> = readonly []>(h: Html.H<M>, options: {
  readonly section: string
  readonly title: string
  readonly actions?: C
}) =>
  sx(h.div, styles.header).children(
    h.div.children(
      h.nav.attr("aria-label", "Breadcrumbs").children(
        sx(h.ol, styles.crumbs).children(
          sx(h.li, styles.crumb).children(options.section, Icon(h, { name: "ChevronRight", size: 14 })),
          sx(h.li.attr("aria-current", "page"), styles.crumb).children(options.title),
        ),
      ),
      sx(h.h1, styles.title).children(options.title),
    ),
    options.actions === undefined ? null : sx(h.div, styles.actions).children(options.actions),
  )

/** A search input with a leading icon, for a page header's actions. */
export const SearchBox = <M>(h: Html.H<M>, options: {
  readonly label: string
  readonly placeholder: string
  readonly value: string
  readonly onInput: (value: string) => M
}) =>
  sx(h.div, styles.search).children(
    sx(h.span, styles.searchIcon).children(Icon(h, { name: "Search", size: 16 })),
    sx(
      h.input.attr("type", "search").attr("aria-label", options.label).attr("placeholder", options.placeholder)
        .value(options.value)
        .on("input", (payload) => options.onInput(payload.value)),
      fieldStyles.input,
      styles.searchInput,
    ),
  )
