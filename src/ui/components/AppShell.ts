import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { fieldStyles } from "./fieldStyles.ts"
import { Icon } from "./icons.ts"
import { TeamSwitcher, type TeamOption } from "./TeamSwitcher.ts"
import { TeamOptionSchema } from "../lib/teams.ts"

export type AppNavId = "overview" | "monitors" | "teams" | "settings"

const AppNavIdSchema = Schema.Literals(["overview", "monitors", "teams", "settings"])

export const NAV_ITEMS: ReadonlyArray<{ id: AppNavId; label: string; icon: "LayoutDashboard" | "Activity" | "Users" | "Settings" }> = [
  { id: "overview", label: "Overview", icon: "LayoutDashboard" },
  { id: "monitors", label: "Monitors", icon: "Activity" },
  { id: "teams", label: "Teams", icon: "Users" },
  { id: "settings", label: "Settings", icon: "Settings" },
]

const styles = stylex.create({
  root: { display: "flex", minHeight: "100svh", backgroundColor: tokens.bg, color: tokens.fg, fontFamily: tokens.fontSans },
  sidebar: {
    width: 264, flexShrink: 0, position: "sticky", top: 0, height: "100svh", display: "flex", flexDirection: "column", gap: 20,
    borderRightWidth: 1, borderRightStyle: "solid", borderRightColor: tokens.border, backgroundColor: tokens.bg, padding: 16,
    "@media (max-width: 767px)": { display: "none", position: "fixed", zIndex: 50, left: 0, top: 0, bottom: 0, height: "100dvh", boxShadow: tokens.shadowMd },
  },
  rail: { width: 68, paddingLeft: 12, paddingRight: 12, alignItems: "center" },
  drawerOpen: { "@media (max-width: 767px)": { display: "flex", width: 264, alignItems: "stretch" } },
  backdrop: { display: "none", "@media (max-width: 767px)": { display: "block", position: "fixed", inset: 0, zIndex: 40, backgroundColor: "hsl(0 0% 0% / 0.4)", borderWidth: 0, padding: 0, cursor: "pointer" } },
  brand: { display: "flex", alignItems: "center", gap: 8, width: "100%", paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4 },
  brandCenter: { paddingLeft: 0, paddingRight: 0, flexDirection: "column" },
  logo: { display: "flex", alignItems: "center", justifyContent: "center", height: 32, width: 32, flexShrink: 0, borderRadius: tokens.radiusSm, backgroundColor: tokens.accent, color: "#fff" },
  brandName: { flexGrow: 1, fontSize: 15, fontWeight: 700, letterSpacing: "-0.01em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  collapseToggle: { display: "inline-flex", alignItems: "center", justifyContent: "center", height: 28, width: 28, flexShrink: 0, borderWidth: 0, borderRadius: tokens.radiusSm, backgroundColor: "transparent", color: tokens.fgMuted, cursor: "pointer", ":hover": { backgroundColor: tokens.bgSubtle, color: tokens.fg } },
  nav: { display: "flex", flexDirection: "column", gap: 4, width: "100%" },
  navLabel: { margin: 0, paddingLeft: 12, paddingRight: 12, paddingTop: 0, paddingBottom: 4, fontSize: 12, fontWeight: 500, color: tokens.fgMuted },
  navItem: { display: "flex", alignItems: "center", gap: 10, width: "100%", borderWidth: 0, borderRadius: tokens.radiusSm, paddingLeft: 12, paddingRight: 12, paddingTop: 8, paddingBottom: 8, fontSize: 14, fontFamily: tokens.fontSans, backgroundColor: "transparent", color: tokens.fgMuted, cursor: "pointer", textAlign: "left", ":hover": { backgroundColor: tokens.bgSubtle, color: tokens.fg } },
  navItemCenter: { justifyContent: "center", paddingLeft: 0, paddingRight: 0 },
  navItemActive: { backgroundColor: tokens.bgSubtle, color: tokens.fg, fontWeight: 600 },
  sideFooter: { marginTop: "auto", display: "flex", flexDirection: "column", gap: 12, width: "100%", borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: tokens.border, paddingTop: 16 },
  sideFooterCenter: { alignItems: "center" },
  userBlock: { display: "flex", flexDirection: "column", gap: 2, paddingLeft: 12, paddingRight: 12 },
  userName: { margin: 0, fontSize: 14, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  userEmail: { margin: 0, marginTop: 2, fontSize: 12, color: tokens.fgMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  signOut: { display: "flex", alignItems: "center", gap: 10, width: "100%", borderWidth: 0, borderRadius: tokens.radiusSm, paddingLeft: 12, paddingRight: 12, paddingTop: 8, paddingBottom: 8, fontSize: 14, fontFamily: tokens.fontSans, backgroundColor: "transparent", color: tokens.fgMuted, cursor: "pointer", textAlign: "left", ":hover": { backgroundColor: tokens.bgSubtle, color: tokens.fg } },
  signOutCenter: { justifyContent: "center", paddingLeft: 0, paddingRight: 0 },
  column: { flexGrow: 1, flexShrink: 1, minWidth: 0, display: "flex", flexDirection: "column" },
  header: { position: "sticky", top: 0, zIndex: 30, borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: tokens.border, backgroundColor: tokens.bg },
  headerInner: { marginLeft: "auto", marginRight: "auto", maxWidth: tokens.maxWidth, display: "flex", alignItems: "center", gap: 12, paddingLeft: 24, paddingRight: 24, paddingTop: 16, paddingBottom: 16 },
  menuButton: { display: "inline-flex", alignItems: "center", justifyContent: "center", height: 36, width: 36, flexShrink: 0, borderRadius: tokens.radiusSm, borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, backgroundColor: "transparent", color: tokens.fg, cursor: "pointer", "@media (min-width: 768px)": { display: "none" } },
  search: { width: "100%", maxWidth: 480, minWidth: 120, flexGrow: 1, flexShrink: 1, "::placeholder": { color: tokens.fgMuted } },
  content: { marginLeft: "auto", marginRight: "auto", width: "100%", maxWidth: tokens.maxWidth, paddingLeft: 24, paddingRight: 24, paddingTop: 32, paddingBottom: 32 },
})

export const AppShellProps = Schema.Struct({
  teams: Schema.Array(TeamOptionSchema),
  currentTeamId: Schema.String,
  userName: Schema.optionalKey(Schema.String),
  userEmail: Schema.optionalKey(Schema.String),
  activeNav: AppNavIdSchema,
  searchQuery: Schema.optionalKey(Schema.String),
})

export const AppShellMessage = UiSchema.TaggedEnum({
  ClickedToggleMenu: {},
  ClickedToggleCollapsed: {},
  ClickedNav: { nav: AppNavIdSchema },
  ClickedCloseMenu: {},
  RequestedTeamChange: { teamId: Schema.String },
  RequestedSignOut: {},
  RequestedQueryChange: { query: Schema.String },
})

export type AppShellMessage = typeof AppShellMessage.Type

export const AppShell = Html.component({
  name: "AppShell",
  props: AppShellProps,
  model: Schema.Struct({ menuOpen: Schema.Boolean, collapsed: Schema.Boolean }),
  message: AppShellMessage,
  events: UiSchema.TaggedEnum({
    RequestedTeamChange: { teamId: Schema.String },
    RequestedSignOut: {},
    RequestedNavChange: { nav: AppNavIdSchema },
    RequestedQueryChange: { query: Schema.String },
  }),
  slots: ["content"],
}).make({
  init: () => ({ menuOpen: false, collapsed: false }),
  update: {
    ClickedToggleMenu: ($) => $.evolve({ menuOpen: !$.model.menuOpen }),
    ClickedToggleCollapsed: ($) => $.evolve({ collapsed: !$.model.collapsed }),
    ClickedNav: ($, { nav }) => $.evolve({ menuOpen: false }).emit(AppShellEmit.RequestedNavChange({ nav })),
    ClickedCloseMenu: ($) => $.evolve({ menuOpen: false }),
    RequestedTeamChange: ($, { teamId }) => $.emit(AppShellEmit.RequestedTeamChange({ teamId })),
    RequestedSignOut: ($) => $.emit(AppShellEmit.RequestedSignOut()),
    RequestedQueryChange: ($, { query }) => $.emit(AppShellEmit.RequestedQueryChange({ query })),
  },
  view: (h, model) => {
    const { teams, currentTeamId, userName, userEmail, activeNav, searchQuery } = h.props
    const menuOpen = model.menuOpen
    const collapsed = model.collapsed
    const rail = collapsed && !menuOpen

    return sx(h.div, styles.root).children(
      menuOpen
        ? sx(h.button.attr("type", "button").attr("aria-label", "Close menu").on("click", AppShellMessage.ClickedCloseMenu()), styles.backdrop)
        : null,
      sx(h.aside.attr("aria-label", "Sidebar").attr("data-collapsed", collapsed ? "true" : "false"), styles.sidebar, rail && styles.rail, menuOpen && styles.drawerOpen).children(
        sx(h.div, styles.brand, rail && styles.brandCenter).children(
          sx(h.div, styles.logo).children(Icon(h, { name: "Activity", size: 16 })),
          rail ? null : sx(h.span, styles.brandName).children("Ferrit"),
          sx(
            h.button.attr("type", "button")
              .attr("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar")
              .attr("title", collapsed ? "Expand sidebar" : "Collapse sidebar")
              .on("click", AppShellMessage.ClickedToggleCollapsed()),
            styles.collapseToggle,
          ).children(Icon(h, { name: collapsed ? "ChevronsRight" : "ChevronsLeft", size: 16 })),
        ),
        sx(h.nav.attr("aria-label", "Primary"), styles.nav).children(
          rail ? null : sx(h.p, styles.navLabel).children("Menu"),
          ...NAV_ITEMS.map(({ id, label, icon }) =>
            sx(
              h.button.attr("type", "button").attr("data-nav", id).attr("aria-label", label).attr("title", label)
                .attr("aria-current", activeNav === id ? "page" : undefined)
                .on("click", AppShellMessage.ClickedNav({ nav: id })),
              styles.navItem,
              rail && styles.navItemCenter,
              activeNav === id && styles.navItemActive,
            ).children(Icon(h, { name: icon, size: 16 }), rail ? null : label)
          ),
        ),
        sx(h.div, styles.sideFooter, rail && styles.sideFooterCenter).children(
          rail ? null : TeamSwitcher(h, {
            props: { teams, currentTeamId },
            onEmit: { RequestedTeamChange: ({ teamId }) => AppShellMessage.RequestedTeamChange({ teamId }) },
          }),
          userName !== undefined && !rail
            ? sx(h.div, styles.userBlock).children(
              sx(h.p, styles.userName).children(userName),
              userEmail !== undefined ? sx(h.p, styles.userEmail).children(userEmail) : null,
            )
            : null,
          userName !== undefined
            ? sx(
              h.button.attr("type", "button").attr("aria-label", "Sign out").attr("title", "Sign out")
                .on("click", AppShellMessage.RequestedSignOut()),
              styles.signOut,
              rail && styles.signOutCenter,
            ).children(Icon(h, { name: "LogOut", size: 16 }), rail ? null : "Sign out")
            : null,
        ),
      ),
      sx(h.div, styles.column).children(
        sx(h.header, styles.header).children(
          sx(h.div, styles.headerInner).children(
            sx(
              h.button.attr("type", "button")
                .attr("aria-label", menuOpen ? "Close menu" : "Open menu")
                .attr("aria-expanded", menuOpen ? "true" : "false")
                .on("click", AppShellMessage.ClickedToggleMenu()),
              styles.menuButton,
            ).children(Icon(h, { name: menuOpen ? "X" : "Menu", size: 18 })),
            sx(
              h.input.attr("type", "search").attr("aria-label", "Search monitors").attr("placeholder", "Search monitors…")
                .value(searchQuery ?? "")
                .on("input", (payload) => AppShellMessage.RequestedQueryChange({ query: payload.value })),
              fieldStyles.input,
              styles.search,
            ),
          ),
        ),
        sx(h.main, styles.content).children(h.slots?.content),
      ),
    )
  },
})

// Typed event constructors for `$.emit`.
const AppShellEmit = UiSchema.TaggedEnum({
  RequestedTeamChange: { teamId: Schema.String },
  RequestedSignOut: {},
  RequestedNavChange: { nav: AppNavIdSchema },
  RequestedQueryChange: { query: Schema.String },
})

export type { TeamOption }
