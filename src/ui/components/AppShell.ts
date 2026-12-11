import { Command, UiSchema } from "@effect/ui"
import { Html, HtmlCommand, HtmlSubscription } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { Icon, type IconName } from "./icons.ts"
import { TeamSwitcher, type TeamOption } from "./TeamSwitcher.ts"
import { TeamOptionSchema } from "../lib/teams.ts"
import { AppRoute } from "../routes.ts"

export type AppNavId = "overview" | "monitors" | "teams" | "settings"

const AppNavIdSchema = Schema.Literals(["overview", "monitors", "teams", "settings"])

export const NAV_GROUPS: ReadonlyArray<{
  readonly label: string
  readonly items: ReadonlyArray<{ readonly id: AppNavId; readonly label: string; readonly icon: IconName; readonly href: () => string }>
}> = [
  {
    label: "Monitoring",
    items: [
      { id: "overview", label: "Overview", icon: "LayoutDashboard", href: () => AppRoute.Overview.href() },
      { id: "monitors", label: "Monitors", icon: "Activity", href: () => AppRoute.Monitors.href() },
    ],
  },
  {
    label: "Workspace",
    items: [
      { id: "teams", label: "Teams", icon: "Users", href: () => AppRoute.Teams.href() },
      { id: "settings", label: "Settings", icon: "Settings", href: () => AppRoute.Settings.href() },
    ],
  },
]

export const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items)

/** The section a nav item sits in, for page breadcrumbs. */
export const navSection = (id: AppNavId): string =>
  NAV_GROUPS.find((group) => group.items.some((item) => item.id === id))?.label ?? ""

export const navLabel = (id: AppNavId): string => NAV_ITEMS.find((item) => item.id === id)?.label ?? ""

/** The sidebar item a route sits under, if any. */
export const navIdOf = (route: AppRoute): AppNavId | undefined =>
  AppRoute.match(route, {
    Overview: () => "overview" as const,
    Monitors: () => "monitors" as const,
    Demo: () => undefined,
    Login: () => undefined,
    Signup: () => undefined,
    Monitor: () => "monitors" as const,
    NewMonitor: () => "monitors" as const,
    NewAutoTest: () => "monitors" as const,
    Teams: () => "teams" as const,
    Settings: () => "settings" as const,
    NotFound: () => undefined,
  })

// Geometry: the rail is 68px wide and every icon (logo, nav, avatar) sits on
// its 34px centre line in both states, so collapsing only slides the edge in
// and fades the text; nothing jumps.
const EXPANDED = 248
const COLLAPSED = 68
const NARROW = "@media (max-width: 767px)"
const EASE = "cubic-bezier(0.4, 0, 0.2, 1)"
const DURATION = "300ms"

const styles = stylex.create({
  root: { minHeight: "100svh", backgroundColor: tokens.bg, color: tokens.fg, fontFamily: tokens.fontSans },

  // --- sidebar -------------------------------------------------------------
  sidebar: {
    position: "fixed", top: 0, bottom: 0, left: 0, zIndex: 50,
    width: EXPANDED,
    backgroundColor: tokens.bg,
    borderRightWidth: 1, borderRightStyle: "solid", borderRightColor: tokens.border,
    transform: { default: "none", [NARROW]: "translateX(-100%)" },
    // Off screen on a phone, so out of the tab order and the accessibility tree too.
    visibility: { default: "visible", [NARROW]: "hidden" },
    boxShadow: { default: null, [NARROW]: tokens.shadowMd },
  },
  sidebarCollapsed: { width: { default: COLLAPSED, [NARROW]: EXPANDED } },
  // Opening shows the drawer at once (no visibility transition), so focus can
  // move into it straight away; closing keeps it visible until the slide ends.
  // Only the drawer itself transitions visibility: closing keeps it visible
  // until the slide ends. Opening (sidebarOpen, applied after this) shows it at
  // once, so focus can move into it straight away.
  sidebarAnimated: { transitionProperty: "width, transform, opacity, visibility" },
  sidebarOpen: { transform: "none", visibility: "visible", transitionProperty: "width, transform, opacity" },
  animated: {
    transitionProperty: "width, transform, margin-left, opacity, grid-template-rows",
    transitionDuration: { default: DURATION, "@media (prefers-reduced-motion: reduce)": "0ms" },
    transitionTimingFunction: EASE,
  },
  inner: { display: "flex", flexDirection: "column", height: "100%", overflowX: "hidden", overflowY: "auto", padding: 12 },

  brand: { display: "flex", alignItems: "center", gap: 10, height: 44, paddingLeft: 6, marginBottom: 12, flexShrink: 0 },
  logo: { display: "flex", alignItems: "center", justifyContent: "center", height: 32, width: 32, flexShrink: 0, borderRadius: tokens.radiusSm, backgroundColor: tokens.accent, color: tokens.accentFg },
  brandName: { fontSize: "0.9375rem", fontWeight: 700, letterSpacing: "-0.01em", whiteSpace: "nowrap" },
  closeButton: { display: { default: "none", [NARROW]: "inline-flex" } },

  // Text that slides out of view with the edge, rather than snapping away.
  fadeText: { whiteSpace: "nowrap", opacity: 1 },
  fadeTextHidden: { opacity: { default: 0, [NARROW]: 1 } },

  nav: { display: "flex", flexDirection: "column", gap: 16, flexGrow: 1 },
  group: { display: "flex", flexDirection: "column", gap: 2 },
  groupLabel: { margin: 0, height: 24, display: "flex", alignItems: "center", paddingLeft: 14, fontSize: "0.6875rem", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.06em", color: tokens.fgMuted, whiteSpace: "nowrap" },
  navItem: {
    display: "flex", alignItems: "center", gap: 12, width: "100%", minHeight: 36,
    borderWidth: 0, borderRadius: tokens.radiusSm, paddingLeft: 14, paddingRight: 14,
    fontSize: "0.875rem", fontWeight: 500, fontFamily: tokens.fontSans, textAlign: "left", whiteSpace: "nowrap",
    backgroundColor: { default: "transparent", ":hover": tokens.bgSubtle },
    color: { default: tokens.fgMuted, ":hover": tokens.fg },
    cursor: "pointer",
    textDecoration: "none",
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 2,
    outlineColor: tokens.accent,
  },
  navItemActive: { backgroundColor: tokens.bgSubtle, color: tokens.fg, fontWeight: 600 },
  navIcon: { display: "flex", flexShrink: 0 },

  footer: { display: "flex", flexDirection: "column", gap: 8, marginTop: 16, paddingTop: 12, borderTopWidth: 1, borderTopStyle: "solid", borderTopColor: tokens.border },
  // grid-template-rows 1fr → 0fr animates the switcher's height down to nothing.
  collapsible: { display: "grid", gridTemplateRows: "1fr", opacity: 1 },
  collapsibleHidden: { gridTemplateRows: { default: "0fr", [NARROW]: "1fr" }, opacity: { default: 0, [NARROW]: 1 }, visibility: { default: "hidden", [NARROW]: "visible" } },
  collapsibleInner: { minHeight: 0, overflow: "hidden", paddingBottom: 4 },
  user: { display: "flex", alignItems: "center", gap: 10, paddingLeft: 6, minHeight: 44 },
  avatar: { display: "grid", placeItems: "center", width: 32, height: 32, flexShrink: 0, borderRadius: 999, backgroundColor: tokens.bgSubtle, color: tokens.fg, fontSize: "0.75rem", fontWeight: 700 },
  userText: { minWidth: 0, lineHeight: 1.3 },
  userName: { fontSize: "0.875rem", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" },
  userEmail: { fontSize: "0.75rem", color: tokens.fgMuted, overflow: "hidden", textOverflow: "ellipsis" },

  // A round handle on the sidebar's edge; its chevron turns over when collapsed.
  handle: {
    display: { default: "inline-flex", [NARROW]: "none" },
    position: "absolute", top: 22, right: -13, zIndex: 1,
    alignItems: "center", justifyContent: "center", width: 26, height: 26, padding: 0,
    borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, borderRadius: 999,
    backgroundColor: tokens.bg, boxShadow: tokens.shadowSm,
    color: { default: tokens.fgMuted, ":hover": tokens.fg },
    cursor: "pointer",
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 2,
    outlineColor: tokens.accent,
    outlineOffset: 2,
  },
  handleIcon: { display: "flex", transform: "rotate(0deg)" },
  handleIconCollapsed: { transform: "rotate(180deg)" },
  handleIconAnimated: {
    transitionProperty: "transform",
    transitionDuration: { default: DURATION, "@media (prefers-reduced-motion: reduce)": "0ms" },
    transitionTimingFunction: EASE,
  },

  iconButton: {
    display: "inline-flex", alignItems: "center", justifyContent: "center", width: 32, height: 32, flexShrink: 0, padding: 0,
    borderWidth: 0, borderRadius: tokens.radiusSm,
    backgroundColor: { default: "transparent", ":hover": tokens.bgSubtle },
    color: { default: tokens.fgMuted, ":hover": tokens.fg },
    cursor: "pointer",
    outlineStyle: { default: "none", ":focus-visible": "solid" },
    outlineWidth: 2,
    outlineColor: tokens.accent,
  },
  backdrop: {
    display: { default: "none", [NARROW]: "block" },
    position: "fixed", inset: 0, zIndex: 40, borderWidth: 0, padding: 0, cursor: "pointer",
    backgroundColor: "hsl(0 0% 0% / 0.4)",
  },

  // --- page column -----------------------------------------------------------
  main: { marginLeft: { default: EXPANDED, [NARROW]: 0 }, minWidth: 0 },
  mainCollapsed: { marginLeft: { default: COLLAPSED, [NARROW]: 0 } },
  topbar: {
    display: { default: "none", [NARROW]: "flex" },
    position: "sticky", top: 0, zIndex: 30, alignItems: "center", gap: 8, height: 56, paddingLeft: 12, paddingRight: 12,
    backgroundColor: tokens.bg, borderBottomWidth: 1, borderBottomStyle: "solid", borderBottomColor: tokens.border,
  },
  topbarBrand: { display: "flex", alignItems: "center", gap: 8, fontSize: "0.9375rem", fontWeight: 700 },
  topbarLogo: { height: 28, width: 28 },
  content: {
    marginLeft: "auto", marginRight: "auto", width: "100%", maxWidth: tokens.maxWidth,
    paddingTop: { default: 40, [NARROW]: 24 }, paddingBottom: { default: 40, [NARROW]: 24 },
    paddingLeft: { default: 40, [NARROW]: 16 }, paddingRight: { default: 40, [NARROW]: 16 },
  },
})

const initials = (name: string | undefined, email: string | undefined): string =>
  (name ?? email ?? "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("")

export const AppShellProps = Schema.Struct({
  teams: Schema.Array(TeamOptionSchema),
  currentTeamId: Schema.String,
  userName: Schema.optionalKey(Schema.String),
  userEmail: Schema.optionalKey(Schema.String),
  activeNav: Schema.optionalKey(AppNavIdSchema),
})

export const AppShellMessage = UiSchema.TaggedEnum({
  ClickedToggleMenu: {},
  ClickedToggleCollapsed: {},
  CompletedLoadSidebarCollapsed: { collapsed: Schema.Boolean },
  ClickedNavLink: {},
  ClickedCloseMenu: {},
  PressedEscape: {},
  RequestedTeamChange: { teamId: Schema.String },
  RequestedSignOut: {},
})

export type AppShellMessage = typeof AppShellMessage.Type

// --- collapsed-sidebar preference ---------------------------------------------

const COLLAPSED_KEY = "ferrit/sidebarCollapsed"

/** Reads the saved collapsed state; a missing or unreadable value means expanded. */
export class LoadSidebarCollapsed extends Command.Service<LoadSidebarCollapsed>()("AppShell/LoadSidebarCollapsed", {
  success: AppShellMessage,
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const kv = yield* KeyValueStore.KeyValueStore
    return () =>
      kv.get(COLLAPSED_KEY).pipe(
        Effect.map((value) => AppShellMessage.CompletedLoadSidebarCollapsed({ collapsed: value === "true" })),
        Effect.orElseSucceed(() => AppShellMessage.CompletedLoadSidebarCollapsed({ collapsed: false })),
      )
  }))
}

/** Saves the collapsed state; a failed write is ignored. */
export class SaveSidebarCollapsed extends Command.Service<SaveSidebarCollapsed>()("AppShell/SaveSidebarCollapsed", {
  args: { collapsed: Schema.Boolean },
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const kv = yield* KeyValueStore.KeyValueStore
    return ({ collapsed }) => kv.set(COLLAPSED_KEY, String(collapsed)).pipe(Effect.ignore)
  }))
}

// --- component ----------------------------------------------------------------

const CloseMenuButton = Html.ref("CloseMenuButton", "button")
const MenuButton = Html.ref("MenuButton", "button")
const focusOn = (ref: typeof CloseMenuButton) => HtmlCommand.focus(ref, () => undefined).pipe(Command.asNoop)

export const AppShell = Html.component({
  name: "AppShell",
  props: AppShellProps,
  // `animate` turns transitions on at the first toggle, so restoring a saved
  // collapsed state on load doesn't play the slide.
  model: Schema.Struct({ menuOpen: Schema.Boolean, collapsed: Schema.Boolean, animate: Schema.Boolean }),
  message: AppShellMessage,
  events: UiSchema.TaggedEnum({
    RequestedTeamChange: { teamId: Schema.String },
    RequestedSignOut: {},
  }),
  slots: ["content"],
}).make({
  init: ($) => $.set({ menuOpen: false, collapsed: false, animate: false }).run(LoadSidebarCollapsed.make()),
  update: {
    ClickedToggleMenu: ($) =>
      $.evolve({ menuOpen: !$.model.menuOpen, animate: true }).run(focusOn($.model.menuOpen ? MenuButton : CloseMenuButton)),
    ClickedToggleCollapsed: ($) => {
      const collapsed = !$.model.collapsed
      return $.evolve({ collapsed, animate: true }).run(SaveSidebarCollapsed.make({ collapsed }))
    },
    CompletedLoadSidebarCollapsed: ($, { collapsed }) => $.evolve({ collapsed }),
    // The link navigates through the Router; the shell only closes the drawer.
    ClickedNavLink: ($) => $.evolve({ menuOpen: false }),
    ClickedCloseMenu: ($) => $.evolve({ menuOpen: false }).run(focusOn(MenuButton)),
    PressedEscape: ($) => $.evolve({ menuOpen: false }).run(focusOn(MenuButton)),
    RequestedTeamChange: ($, { teamId }) => $.emit(AppShellEmit.RequestedTeamChange({ teamId })),
    RequestedSignOut: ($) => $.evolve({ menuOpen: false }).emit(AppShellEmit.RequestedSignOut()),
  },
  subscriptions: ({ model }) =>
    model.menuOpen
      ? [HtmlSubscription.shortcuts([{ key: "Escape", message: AppShellMessage.PressedEscape(), whileTyping: true }])]
      : [],
  view: (h, model) => {
    const { teams, currentTeamId, userName, userEmail, activeNav } = h.props
    const { menuOpen, collapsed, animate } = model
    const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar"
    const text = sx(h.span, styles.fadeText, animate && styles.animated, collapsed && styles.fadeTextHidden)

    const logo = sx(h.div, styles.logo).children(Icon(h, { name: "Activity", size: 16 }))

    const sidebar = sx(
      h.aside.attr("id", "sidebar").attr("aria-label", menuOpen ? "Menu" : "Sidebar").attr("data-collapsed", collapsed ? "true" : "false")
        .attr("role", menuOpen ? "dialog" : undefined).attr("aria-modal", menuOpen ? "true" : undefined),
      styles.sidebar,
      animate && styles.animated,
      animate && styles.sidebarAnimated,
      collapsed && styles.sidebarCollapsed,
      menuOpen && styles.sidebarOpen,
    ).children(
      sx(
        h.button.attr("type", "button").attr("aria-label", toggleLabel).attr("title", toggleLabel)
          .attr("aria-expanded", collapsed ? "false" : "true").attr("aria-controls", "sidebar")
          .on("click", AppShellMessage.ClickedToggleCollapsed()),
        styles.handle,
      ).children(
        sx(h.span, styles.handleIcon, animate && styles.handleIconAnimated, collapsed && styles.handleIconCollapsed)
          .children(Icon(h, { name: "ChevronsLeft", size: 14 })),
      ),
      sx(h.div, styles.inner).children(
        sx(h.div, styles.brand).children(
          logo,
          sx(h.span, styles.brandName, styles.fadeText, animate && styles.animated, collapsed && styles.fadeTextHidden).children("Ferrit"),
          sx(
            h.button.ref(CloseMenuButton).attr("type", "button").attr("aria-label", "Close menu").on("click", AppShellMessage.ClickedCloseMenu()),
            styles.iconButton,
            styles.closeButton,
          ).children(Icon(h, { name: "X", size: 18 })),
        ),
        sx(h.nav.attr("aria-label", "Primary"), styles.nav).children(
          ...NAV_GROUPS.map((group) =>
            sx(h.div.key(group.label), styles.group).children(
              sx(h.p, styles.groupLabel, animate && styles.animated, collapsed && styles.fadeTextHidden).children(group.label),
              ...group.items.map(({ id, label, icon, href }) =>
                sx(
                  h.a.key(id).attr("href", href()).attr("data-nav", id).attr("aria-label", label).attr("title", label)
                    .attr("aria-current", activeNav === id ? "page" : undefined)
                    .on("click", AppShellMessage.ClickedNavLink()),
                  styles.navItem,
                  activeNav === id && styles.navItemActive,
                ).children(sx(h.span, styles.navIcon).children(Icon(h, { name: icon, size: 16 })), text.children(label))
              ),
            )
          ),
        ),
        sx(h.div, styles.footer).children(
          sx(h.div, styles.collapsible, animate && styles.animated, collapsed && styles.collapsibleHidden).children(
            sx(h.div, styles.collapsibleInner).children(
              TeamSwitcher(h, {
                props: { teams, currentTeamId },
                onEmit: { RequestedTeamChange: ({ teamId }) => AppShellMessage.RequestedTeamChange({ teamId }) },
              }),
            ),
          ),
          userName !== undefined || userEmail !== undefined
            ? sx(h.div.attr("title", userName ?? userEmail), styles.user).children(
              sx(h.span.attr("aria-hidden", "true"), styles.avatar).children(initials(userName, userEmail)),
              sx(h.div, styles.userText, styles.fadeText, animate && styles.animated, collapsed && styles.fadeTextHidden).children(
                sx(h.div, styles.userName).children(userName ?? userEmail),
                userName !== undefined && userEmail !== undefined ? sx(h.div, styles.userEmail).children(userEmail) : null,
              ),
            )
            : null,
          userName !== undefined
            ? sx(
              h.button.attr("type", "button").attr("aria-label", "Sign out").attr("title", "Sign out")
                .on("click", AppShellMessage.RequestedSignOut()),
              styles.navItem,
            ).children(sx(h.span, styles.navIcon).children(Icon(h, { name: "LogOut", size: 16 })), text.children("Sign out"))
            : null,
        ),
      ),
    )

    return sx(h.div, styles.root).children(
      sidebar,
      menuOpen
        ? sx(h.button.attr("type", "button").attr("aria-label", "Close menu").attr("tabindex", "-1").on("click", AppShellMessage.ClickedCloseMenu()), styles.backdrop)
        : null,
      sx(h.div.attr("inert", menuOpen ? "" : undefined), styles.main, animate && styles.animated, collapsed && styles.mainCollapsed).children(
        sx(h.header, styles.topbar).children(
          sx(
            h.button.ref(MenuButton).attr("type", "button")
              .attr("aria-label", menuOpen ? "Close menu" : "Open menu")
              .attr("aria-expanded", menuOpen ? "true" : "false")
              .attr("aria-controls", "sidebar")
              .on("click", AppShellMessage.ClickedToggleMenu()),
            styles.iconButton,
          ).children(Icon(h, { name: "Menu", size: 18 })),
          sx(h.div, styles.topbarBrand).children(sx(h.div, styles.logo, styles.topbarLogo).children(Icon(h, { name: "Activity", size: 14 })), "Ferrit"),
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
})

export type { TeamOption }
