import * as stylex from "@stylexjs/stylex"
import { Activity, Bell, ShieldCheck, Users, Zap } from "lucide-react"
import { LoginForm } from "./LoginForm.tsx"
import { SignupForm } from "./SignupForm.tsx"
import { StatusBadge } from "./StatusBadge.tsx"
import { tokens } from "../tokens.stylex.ts"

export type AuthView = "login" | "signup"

export interface AuthPageProps {
  readonly view: AuthView
  readonly pending: boolean
  readonly error?: string | undefined
  readonly onLogin: (input: { email: string; password: string }) => void
  readonly onSignup: (input: { name: string; email: string; password: string }) => void
  readonly onViewChange: (view: AuthView) => void
}

const ink = {
  bg: "hsl(250 18% 8%)",
  panel: "hsl(250 16% 12%)",
  border: "hsl(250 12% 20%)",
  fg: "hsl(0 0% 98%)",
  muted: "hsl(250 8% 68%)",
} as const

const FEATURES = [
  {
    icon: Zap,
    title: "Checks every minute",
    body: "1–60 minute intervals with redirect and timeout handling.",
  },
  {
    icon: Bell,
    title: "Down and recovery alerts",
    body: "Email alerts the moment a monitor fails — and when it recovers.",
  },
  {
    icon: Users,
    title: "Built for teams",
    body: "Share monitors across your team with role-based access.",
  },
  {
    icon: ShieldCheck,
    title: "Safe by default",
    body: "SSRF protection and credential-free URL checks on every request.",
  },
] as const

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: {
      default: "row",
      "@media (max-width: 900px)": "column",
    },
    minHeight: "100svh",
    backgroundColor: tokens.bg,
    fontFamily: tokens.fontSans,
  },
  brand: {
    flexGrow: 1.1,
    flexShrink: 1,
    flexBasis: "0%",
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    gap: 32,
    backgroundColor: ink.bg,
    color: ink.fg,
    paddingLeft: 56,
    paddingRight: 56,
    paddingTop: 64,
    paddingBottom: 64,
    "@media (max-width: 900px)": {
      gap: 20,
      paddingLeft: 24,
      paddingRight: 24,
      paddingTop: 40,
      paddingBottom: 40,
    },
  },
  logoRow: {
    display: "flex",
    alignItems: "center",
    gap: 12,
  },
  logoMark: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: 36,
    width: 36,
    borderRadius: tokens.radiusSm,
    backgroundColor: tokens.accent,
    color: "#fff",
  },
  logoName: {
    fontSize: 18,
    fontWeight: 700,
    letterSpacing: "-0.01em",
  },
  eyebrow: {
    margin: 0,
    fontSize: 12,
    fontWeight: 600,
    letterSpacing: "0.14em",
    textTransform: "uppercase",
    color: ink.muted,
  },
  headline: {
    margin: 0,
    marginTop: 12,
    fontSize: {
      default: 44,
      "@media (max-width: 900px)": 32,
    },
    lineHeight: 1.08,
    fontWeight: 650,
    letterSpacing: "-0.03em",
    color: ink.fg,
    textWrap: "balance",
  },
  subhead: {
    margin: 0,
    marginTop: 16,
    fontSize: 17,
    lineHeight: 1.55,
    color: ink.muted,
    maxWidth: 480,
  },
  features: {
    margin: 0,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: 20,
  },
  featureRow: {
    display: "flex",
    alignItems: "flex-start",
    gap: 14,
  },
  featureIcon: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    height: 36,
    width: 36,
    borderRadius: tokens.radiusSm,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: ink.border,
    color: tokens.accent,
  },
  featureTitle: {
    margin: 0,
    fontSize: 15,
    fontWeight: 600,
    color: ink.fg,
  },
  featureBody: {
    margin: 0,
    marginTop: 2,
    fontSize: 14,
    lineHeight: 1.5,
    color: ink.muted,
  },
  preview: {
    borderRadius: tokens.radius,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: ink.border,
    backgroundColor: ink.panel,
    padding: 20,
    maxWidth: 480,
    "@media (max-width: 900px)": {
      display: "none",
    },
  },
  previewHead: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  previewTitle: {
    margin: 0,
    fontSize: 14,
    fontWeight: 600,
    color: ink.fg,
  },
  previewWindow: {
    fontSize: 12,
    color: ink.muted,
  },
  previewRows: {
    margin: 0,
    marginTop: 12,
    padding: 0,
    listStyle: "none",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  previewRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  previewName: {
    fontSize: 14,
    color: ink.muted,
  },
  auth: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "0%",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 24,
    paddingRight: 24,
    paddingTop: 48,
    paddingBottom: 48,
  },
  authInner: {
    width: "100%",
    maxWidth: 400,
  },
  authTitle: {
    margin: 0,
    fontSize: 28,
    fontWeight: 650,
    letterSpacing: "-0.02em",
    color: tokens.fg,
  },
  authSub: {
    margin: 0,
    marginTop: 8,
    marginBottom: 24,
    fontSize: 15,
    lineHeight: 1.5,
    color: tokens.fgMuted,
  },
  switcher: {
    margin: 0,
    marginTop: 20,
    textAlign: "center",
    fontSize: 14,
    color: tokens.fgMuted,
  },
  switcherButton: {
    backgroundColor: "transparent",
    borderWidth: 0,
    padding: 0,
    fontSize: 14,
    fontWeight: 600,
    color: tokens.accent,
    cursor: "pointer",
    textDecorationLine: "none",
    ":hover": {
      textDecorationLine: "underline",
    },
  },
  finePrint: {
    margin: 0,
    marginTop: 24,
    textAlign: "center",
    fontSize: 12,
    lineHeight: 1.6,
    color: tokens.fgMuted,
  },
})

export function AuthPage({ view, pending, error, onLogin, onSignup, onViewChange }: AuthPageProps) {
  const isLogin = view === "login"
  return (
    <div {...stylex.props(styles.root)}>
      <section aria-label="Why Ferrit" {...stylex.props(styles.brand)}>
        <div {...stylex.props(styles.logoRow)}>
          <span {...stylex.props(styles.logoMark)}>
            <Activity size={20} />
          </span>
          <span {...stylex.props(styles.logoName)}>Ferrit</span>
        </div>

        <div>
          <p {...stylex.props(styles.eyebrow)}>Uptime monitoring</p>
          <h1 {...stylex.props(styles.headline)}>Know the minute your site goes down.</h1>
          <p {...stylex.props(styles.subhead)}>
            Ferrit watches your sites around the clock and alerts your team before
            customers notice — setup takes less than a minute.
          </p>
        </div>

        <ul {...stylex.props(styles.features)}>
          {FEATURES.map((f) => (
            <li key={f.title} {...stylex.props(styles.featureRow)}>
              <span {...stylex.props(styles.featureIcon)}>
                <f.icon size={18} />
              </span>
              <div>
                <p {...stylex.props(styles.featureTitle)}>{f.title}</p>
                <p {...stylex.props(styles.featureBody)}>{f.body}</p>
              </div>
            </li>
          ))}
        </ul>

        <div {...stylex.props(styles.preview)} aria-hidden="true">
          <div {...stylex.props(styles.previewHead)}>
            <p {...stylex.props(styles.previewTitle)}>All systems operational</p>
            <span {...stylex.props(styles.previewWindow)}>last 7 days</span>
          </div>
          <ul {...stylex.props(styles.previewRows)}>
            <li {...stylex.props(styles.previewRow)}>
              <span {...stylex.props(styles.previewName)}>Shop checkout</span>
              <StatusBadge status="up" />
            </li>
            <li {...stylex.props(styles.previewRow)}>
              <span {...stylex.props(styles.previewName)}>Marketing site</span>
              <StatusBadge status="up" />
            </li>
          </ul>
        </div>
      </section>

      <main {...stylex.props(styles.auth)}>
        <div {...stylex.props(styles.authInner)}>
          <h2 {...stylex.props(styles.authTitle)}>
            {isLogin ? "Welcome back" : "Create your account"}
          </h2>
          <p {...stylex.props(styles.authSub)}>
            {isLogin
              ? "Log in to check on your monitors."
              : "Start monitoring in under a minute. No credit card required."}
          </p>

          {isLogin ? (
            <LoginForm pending={pending} error={error} onSubmit={onLogin} />
          ) : (
            <SignupForm pending={pending} error={error} onSubmit={onSignup} />
          )}

          <p {...stylex.props(styles.switcher)}>
            {isLogin ? (
              <>
                No account yet?{" "}
                <button
                  type="button"
                  {...stylex.props(styles.switcherButton)}
                  onClick={() => onViewChange("signup")}
                >
                  Create one
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  {...stylex.props(styles.switcherButton)}
                  onClick={() => onViewChange("login")}
                >
                  Log in
                </button>
              </>
            )}
          </p>

          <p {...stylex.props(styles.finePrint)}>
            Your session is protected with secure, http-only cookies.
          </p>
        </div>
      </main>
    </div>
  )
}
