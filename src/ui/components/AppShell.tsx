import { useState, type ReactNode } from "react"
import * as stylex from "@stylexjs/stylex"
import {
  Activity,
  ChevronsLeft,
  ChevronsRight,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  Users,
  X,
} from "lucide-react"
import { TeamSwitcher, type TeamOption } from "./TeamSwitcher.tsx"
import { fieldStyles } from "./fieldStyles.ts"
import { tokens } from "../tokens.stylex.ts"

// Laravel-kit-style app shell ported to StyleX: collapsible sidebar
// (full labels ↔ icon rail) on desktop, slide-over drawer on mobile,
// sticky header with global monitor search, single content column.
// Pure presentation — navigation and search are controlled by the parent
// via `activeNav`/`onNavChange` and `searchQuery`/`onSearchChange`, so no
// router is required.

export type AppNavId = "overview" | "monitors" | "teams" | "settings"

export interface AppShellProps {
  readonly teams: ReadonlyArray<TeamOption>
  readonly currentTeamId: string
  readonly onTeamChange: (teamId: string) => void
  readonly userName?: string
  readonly userEmail?: string
  readonly onSignOut: () => void
  readonly activeNav: AppNavId
  readonly onNavChange: (nav: AppNavId) => void
  readonly defaultMenuOpen?: boolean
  readonly defaultCollapsed?: boolean
  readonly searchQuery?: string
  readonly onSearchChange?: (query: string) => void
  readonly children: ReactNode
}

const NAV_ITEMS: ReadonlyArray<{ id: AppNavId; label: string; Icon: typeof Activity }> = [
  { id: "overview", label: "Overview", Icon: LayoutDashboard },
  { id: "monitors", label: "Monitors", Icon: Activity },
  { id: "teams", label: "Teams", Icon: Users },
  { id: "settings", label: "Settings", Icon: Settings },
]

const styles = stylex.create({
  root: {
    display: "flex",
    minHeight: "100svh",
    backgroundColor: tokens.bg,
    color: tokens.fg,
    fontFamily: tokens.fontSans,
  },
  sidebar: {
    width: 264,
    flexShrink: 0,
    position: "sticky",
    top: 0,
    height: "100svh",
    display: "flex",
    flexDirection: "column",
    gap: 20,
    borderRightWidth: 1,
    borderRightStyle: "solid",
    borderRightColor: tokens.border,
    backgroundColor: tokens.bg,
    padding: 16,
    "@media (max-width: 767px)": {
      display: "none",
      position: "fixed",
      zIndex: 50,
      left: 0,
      top: 0,
      bottom: 0,
      height: "100dvh",
      boxShadow: tokens.shadowMd,
    },
  },
  rail: {
    width: 68,
    paddingLeft: 12,
    paddingRight: 12,
    alignItems: "center",
  },
  drawerOpen: {
    "@media (max-width: 767px)": {
      display: "flex",
      width: 264,
      alignItems: "stretch",
    },
  },
  backdrop: {
    display: "none",
    "@media (max-width: 767px)": {
      display: "block",
      position: "fixed",
      inset: 0,
      zIndex: 40,
      backgroundColor: "hsl(0 0% 0% / 0.4)",
      borderWidth: 0,
      padding: 0,
      cursor: "pointer",
    },
  },
  brand: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    width: "100%",
    paddingLeft: 8,
    paddingRight: 8,
    paddingTop: 4,
    paddingBottom: 4,
  },
  brandCenter: {
    paddingLeft: 0,
    paddingRight: 0,
    flexDirection: "column",
  },
  logo: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: 32,
    width: 32,
    flexShrink: 0,
    borderRadius: tokens.radiusSm,
    backgroundColor: tokens.accent,
    color: "#fff",
  },
  brandName: {
    flexGrow: 1,
    fontSize: 15,
    fontWeight: 700,
    letterSpacing: "-0.01em",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  collapseToggle: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    height: 28,
    width: 28,
    flexShrink: 0,
    borderWidth: 0,
    borderRadius: tokens.radiusSm,
    backgroundColor: "transparent",
    color: tokens.fgMuted,
    cursor: "pointer",
    ":hover": {
      backgroundColor: tokens.bgSubtle,
      color: tokens.fg,
    },
  },
  nav: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    width: "100%",
  },
  navLabel: {
    margin: 0,
    paddingLeft: 12,
    paddingRight: 12,
    paddingTop: 0,
    paddingBottom: 4,
    fontSize: 12,
    fontWeight: 500,
    color: tokens.fgMuted,
  },
  navItem: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    width: "100%",
    borderWidth: 0,
    borderRadius: tokens.radiusSm,
    paddingLeft: 12,
    paddingRight: 12,
    paddingTop: 8,
    paddingBottom: 8,
    fontSize: 14,
    fontFamily: tokens.fontSans,
    backgroundColor: "transparent",
    color: tokens.fgMuted,
    cursor: "pointer",
    textAlign: "left",
    ":hover": {
      backgroundColor: tokens.bgSubtle,
      color: tokens.fg,
    },
  },
  navItemCenter: {
    justifyContent: "center",
    paddingLeft: 0,
    paddingRight: 0,
  },
  navItemActive: {
    backgroundColor: tokens.bgSubtle,
    color: tokens.fg,
    fontWeight: 600,
  },
  sideFooter: {
    marginTop: "auto",
    display: "flex",
    flexDirection: "column",
    gap: 12,
    width: "100%",
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.border,
    paddingTop: 16,
  },
  sideFooterCenter: {
    alignItems: "center",
  },
  userBlock: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    paddingLeft: 12,
    paddingRight: 12,
  },
  userName: {
    margin: 0,
    fontSize: 14,
    fontWeight: 600,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  userEmail: {
    margin: 0,
    marginTop: 2,
    fontSize: 12,
    color: tokens.fgMuted,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  signOut: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    width: "100%",
    borderWidth: 0,
    borderRadius: tokens.radiusSm,
    paddingLeft: 12,
    paddingRight: 12,
    paddingTop: 8,
    paddingBottom: 8,
    fontSize: 14,
    fontFamily: tokens.fontSans,
    backgroundColor: "transparent",
    color: tokens.fgMuted,
    cursor: "pointer",
    textAlign: "left",
    ":hover": {
      backgroundColor: tokens.bgSubtle,
      color: tokens.fg,
    },
  },
  signOutCenter: {
    justifyContent: "center",
    paddingLeft: 0,
    paddingRight: 0,
  },
  column: {
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
  },
  header: {
    position: "sticky",
    top: 0,
    zIndex: 30,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.border,
    backgroundColor: tokens.bg,
  },
  headerInner: {
    marginLeft: "auto",
    marginRight: "auto",
    maxWidth: tokens.maxWidth,
    display: "flex",
    alignItems: "center",
    gap: 12,
    paddingLeft: 24,
    paddingRight: 24,
    paddingTop: 16,
    paddingBottom: 16,
  },
  menuButton: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    height: 36,
    width: 36,
    flexShrink: 0,
    borderRadius: tokens.radiusSm,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    backgroundColor: "transparent",
    color: tokens.fg,
    cursor: "pointer",
    "@media (min-width: 768px)": {
      display: "none",
    },
  },
  search: {
    width: "100%",
    maxWidth: 480,
    minWidth: 120,
    flexGrow: 1,
    flexShrink: 1,
    "::placeholder": {
      color: tokens.fgMuted,
    },
  },
  content: {
    marginLeft: "auto",
    marginRight: "auto",
    width: "100%",
    maxWidth: tokens.maxWidth,
    paddingLeft: 24,
    paddingRight: 24,
    paddingTop: 32,
    paddingBottom: 32,
  },
})

export function AppShell({
  teams,
  currentTeamId,
  onTeamChange,
  userName,
  userEmail,
  onSignOut,
  activeNav,
  onNavChange,
  defaultMenuOpen = false,
  defaultCollapsed = false,
  searchQuery,
  onSearchChange,
  children,
}: AppShellProps) {
  const [menuOpen, setMenuOpen] = useState(defaultMenuOpen)
  const [collapsed, setCollapsed] = useState(defaultCollapsed)
  // On mobile the drawer always opens full-width, even from rail mode.
  const rail = collapsed && !menuOpen

  const closeMenu = (): void => setMenuOpen(false)
  const handleNav = (nav: AppNavId): void => {
    onNavChange(nav)
    closeMenu()
  }

  return (
    <div {...stylex.props(styles.root)}>
      {menuOpen ? (
        <button type="button" aria-label="Close menu" {...stylex.props(styles.backdrop)} onClick={closeMenu} />
      ) : null}
      <aside
        aria-label="Sidebar"
        data-collapsed={collapsed}
        {...stylex.props(styles.sidebar, rail && styles.rail, menuOpen && styles.drawerOpen)}
      >
        <div {...stylex.props(styles.brand, rail && styles.brandCenter)}>
          <div {...stylex.props(styles.logo)}>
            <Activity size={16} />
          </div>
          {rail ? null : <span {...stylex.props(styles.brandName)}>Ferrit</span>}
          <button
            type="button"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed((c) => !c)}
            {...stylex.props(styles.collapseToggle)}
          >
            {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          </button>
        </div>
        <nav aria-label="Primary" {...stylex.props(styles.nav)}>
          {rail ? null : <p {...stylex.props(styles.navLabel)}>Menu</p>}
          {NAV_ITEMS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              data-nav={id}
              aria-label={label}
              aria-current={activeNav === id ? "page" : undefined}
              title={label}
              onClick={() => handleNav(id)}
              {...stylex.props(styles.navItem, rail && styles.navItemCenter, activeNav === id && styles.navItemActive)}
            >
              <Icon size={16} />
              {rail ? null : label}
            </button>
          ))}
        </nav>
        <div {...stylex.props(styles.sideFooter, rail && styles.sideFooterCenter)}>
          {rail ? null : (
            <TeamSwitcher teams={teams} currentTeamId={currentTeamId} onChange={onTeamChange} />
          )}
          {userName !== undefined && !rail ? (
            <div {...stylex.props(styles.userBlock)}>
              <p {...stylex.props(styles.userName)}>{userName}</p>
              {userEmail !== undefined ? <p {...stylex.props(styles.userEmail)}>{userEmail}</p> : null}
            </div>
          ) : null}
          {userName !== undefined ? (
            <button
              type="button"
              aria-label="Sign out"
              title="Sign out"
              {...stylex.props(styles.signOut, rail && styles.signOutCenter)}
              onClick={onSignOut}
            >
              <LogOut size={16} />
              {rail ? null : "Sign out"}
            </button>
          ) : null}
        </div>
      </aside>

      <div {...stylex.props(styles.column)}>
        <header {...stylex.props(styles.header)}>
          <div {...stylex.props(styles.headerInner)}>
            <button
              type="button"
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
              {...stylex.props(styles.menuButton)}
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
            {onSearchChange !== undefined ? (
              <input
                type="search"
                aria-label="Search monitors"
                placeholder="Search monitors…"
                value={searchQuery ?? ""}
                onChange={(e) => onSearchChange(e.target.value)}
                {...stylex.props(fieldStyles.input, styles.search)}
              />
            ) : null}
          </div>
        </header>
        <main {...stylex.props(styles.content)}>{children}</main>
      </div>
    </div>
  )
}
