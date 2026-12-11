import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { Icon } from "./icons.ts"
import { LoginForm } from "./LoginForm.ts"
import { SignupForm } from "./SignupForm.ts"
import { StatusBadge } from "./StatusBadge.ts"
import { authClient } from "../api/auth-client.ts"
import { Session } from "../api/queries.ts"

export type AuthView = "login" | "signup"

const ink = {
  bg: "hsl(250 18% 8%)",
  panel: "hsl(250 16% 12%)",
  border: "hsl(250 12% 20%)",
  fg: "hsl(0 0% 98%)",
  muted: "hsl(250 8% 68%)",
} as const

const FEATURES = [
  { icon: "Zap" as const, title: "Checks every minute", body: "Uptime checks on 1–60 minute intervals with redirect and timeout handling." },
  { icon: "Activity" as const, title: "Auto tests", body: "Describe what a customer does in plain English; Ferrit runs it in a real browser and tells you which step broke." },
  { icon: "Bell" as const, title: "Down and recovery alerts", body: "Email alerts the moment a monitor fails — and when it recovers." },
  { icon: "Users" as const, title: "Built for teams", body: "Share monitors across your team with role-based access." },
  { icon: "ShieldCheck" as const, title: "Safe by default", body: "SSRF protection and credential-free URL checks on every request." },
]

const styles = stylex.create({
  root: { display: "flex", flexDirection: { default: "row", "@media (max-width: 900px)": "column" }, minHeight: "100svh", backgroundColor: tokens.bg, fontFamily: tokens.fontSans },
  brand: { flexGrow: 1.1, flexShrink: 1, flexBasis: "0%", display: "flex", flexDirection: "column", justifyContent: "center", gap: 32, backgroundColor: ink.bg, color: ink.fg, paddingLeft: 56, paddingRight: 56, paddingTop: 64, paddingBottom: 64, "@media (max-width: 900px)": { gap: 20, paddingLeft: 24, paddingRight: 24, paddingTop: 40, paddingBottom: 40 } },
  logoRow: { display: "flex", alignItems: "center", gap: 12 },
  logoMark: { display: "flex", alignItems: "center", justifyContent: "center", height: 36, width: 36, borderRadius: tokens.radiusSm, backgroundColor: tokens.accent, color: "#fff" },
  logoName: { fontSize: "1.125rem", fontWeight: 700, letterSpacing: "-0.01em" },
  eyebrow: { margin: 0, fontSize: "0.75rem", fontWeight: 600, letterSpacing: "0.14em", textTransform: "uppercase", color: ink.muted },
  headline: { margin: 0, marginTop: 12, fontSize: { default: "2.75rem", "@media (max-width: 900px)": "2rem" }, lineHeight: 1.08, fontWeight: 650, letterSpacing: "-0.03em", color: ink.fg, textWrap: "balance" },
  subhead: { margin: 0, marginTop: 16, fontSize: "1.0625rem", lineHeight: 1.55, color: ink.muted, maxWidth: 480 },
  features: { margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 20 },
  featureRow: { display: "flex", alignItems: "flex-start", gap: 14 },
  featureIcon: { display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, height: 36, width: 36, borderRadius: tokens.radiusSm, backgroundColor: ink.panel, borderWidth: 1, borderStyle: "solid", borderColor: ink.border, color: tokens.accent },
  featureTitle: { margin: 0, fontSize: "0.9375rem", fontWeight: 600, color: ink.fg },
  featureBody: { margin: 0, marginTop: 2, fontSize: "0.875rem", lineHeight: 1.5, color: ink.muted },
  preview: { borderRadius: tokens.radius, borderWidth: 1, borderStyle: "solid", borderColor: ink.border, backgroundColor: ink.panel, padding: 20, maxWidth: 480, "@media (max-width: 900px)": { display: "none" } },
  previewHead: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 },
  previewTitle: { margin: 0, fontSize: "0.875rem", fontWeight: 600, color: ink.fg },
  previewWindow: { fontSize: "0.75rem", color: ink.muted },
  previewRows: { margin: 0, marginTop: 12, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 },
  previewRow: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 },
  previewName: { fontSize: "0.875rem", color: ink.muted },
  auth: { flexGrow: 1, flexShrink: 1, flexBasis: "0%", display: "flex", alignItems: "center", justifyContent: "center", paddingLeft: 24, paddingRight: 24, paddingTop: 48, paddingBottom: 48 },
  authInner: { width: "100%", maxWidth: 400 },
  authTitle: { margin: 0, fontSize: "1.75rem", fontWeight: 650, letterSpacing: "-0.02em", color: tokens.fg },
  authSub: { margin: 0, marginTop: 8, marginBottom: 24, fontSize: "0.9375rem", lineHeight: 1.5, color: tokens.fgMuted },
  switcher: { margin: 0, marginTop: 20, textAlign: "center", fontSize: "0.875rem", color: tokens.fgMuted },
  switcherButton: { backgroundColor: "transparent", borderWidth: 0, padding: 0, fontSize: "0.875rem", fontWeight: 600, color: tokens.accentText, cursor: "pointer", textDecorationLine: "none", ":hover": { textDecorationLine: "underline" } },
  finePrint: { margin: 0, marginTop: 24, textAlign: "center", fontSize: "0.75rem", lineHeight: 1.6, color: tokens.fgMuted },
})

// --- Message ---

export const AuthPageMessage = UiSchema.TaggedEnum({
  SelectedView: { view: Schema.Literals(["login", "signup"]) },
  SubmittedLogin: { email: Schema.String, password: Schema.String },
  SubmittedSignup: { name: Schema.String, email: Schema.String, password: Schema.String },
  SucceededSignIn: {},
  FailedSignIn: { message: Schema.String },
  SucceededSignUp: {},
  FailedSignUp: { message: Schema.String },
})

export type AuthPageMessage = typeof AuthPageMessage.Type

// --- Commands --------------------------------------------------------------

export class SignIn extends Command.Service<SignIn>()("SignIn", {
  args: { email: Schema.String, password: Schema.String },
  success: AuthPageMessage,
}) {
  static readonly layer = this.toLayer(({ email, password }) =>
    Effect.tryPromise({
      try: async () => {
        const res = await authClient.signIn.email({ email, password })
        return res.error === null || res.error === undefined
          ? AuthPageMessage.SucceededSignIn()
          : AuthPageMessage.FailedSignIn({ message: "Invalid email or password" })
      },
      catch: () => AuthPageMessage.FailedSignIn({ message: "Invalid email or password" }),
    }).pipe(
      Effect.orElseSucceed(() => AuthPageMessage.FailedSignIn({ message: "Invalid email or password" })),
      Effect.tap((m) => m._tag === "SucceededSignIn" ? Session.invalidate() : Effect.void),
    )
  )
}

export class SignUp extends Command.Service<SignUp>()("SignUp", {
  args: { name: Schema.String, email: Schema.String, password: Schema.String },
  success: AuthPageMessage,
}) {
  static readonly layer = this.toLayer(({ name, email, password }) =>
    Effect.tryPromise({
      try: async () => {
        const res = await authClient.signUp.email({ name, email, password })
        if (res.error === null || res.error === undefined) {
          return AuthPageMessage.SucceededSignUp()
        }
        return AuthPageMessage.FailedSignUp({ message: res.error.message ?? "Could not create account" })
      },
      catch: () => AuthPageMessage.FailedSignUp({ message: "Could not create account" }),
    }).pipe(
      Effect.orElseSucceed(() => AuthPageMessage.FailedSignUp({ message: "Could not create account" })),
      Effect.tap((m) => m._tag === "SucceededSignUp" ? Session.invalidate() : Effect.void),
    )
  )
}

// --- Component -------------------------------------------------------------

export const AuthPageProps = Schema.Struct({
  /** Open on the sign-up form, as /signup and the playground's "Create an account" link do. */
  initialView: Schema.optionalKey(Schema.Literals(["login", "signup"])),
})

const AuthPageBase = Html.component({
  name: "AuthPage",
  props: AuthPageProps,
  model: Schema.Struct({ view: Schema.Literals(["login", "signup"]), error: Schema.NullOr(Schema.String) }),
  message: AuthPageMessage,
}).make({
  init: ($) => ({ view: $.props.initialView ?? ("login" as const), error: null }),
  update: {
    SelectedView: ($, { view }) => $.evolve({ view, error: null }),
    SubmittedLogin: ($, { email, password }) =>
      $.evolve({ error: null }).run(SignIn.make({ email, password })),
    SubmittedSignup: ($, { name, email, password }) =>
      $.evolve({ error: null }).run(SignUp.make({ name, email, password })),
    SucceededSignIn: ($) => $.evolve({ error: null }),
    FailedSignIn: ($, { message }) => $.evolve({ error: message }),
    SucceededSignUp: ($) => $.evolve({ error: null }),
    FailedSignUp: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const isLogin = model.view === "login"
    const pending = h.isRunning(SignIn) || h.isRunning(SignUp)
    const error = model.error ?? undefined
    return sx(h.div, styles.root).children(
      sx(h.section.attr("aria-label", "Why Ferrit"), styles.brand).children(
        sx(h.div, styles.logoRow).children(
          sx(h.span, styles.logoMark).children(Icon(h, { name: "Activity", size: 20 })),
          sx(h.span, styles.logoName).children("Ferrit"),
        ),
        h.div.children(
          sx(h.p, styles.eyebrow).children("Website monitoring"),
          sx(h.h1, styles.headline).children("Know the minute your site, or a key user flow, breaks."),
          sx(h.p, styles.subhead).children(
            "Ferrit checks your sites and runs auto tests of your key flows in a real browser around the clock, and tells your team what broke before customers notice.",
          ),
        ),
        sx(h.ul, styles.features).children(
          ...FEATURES.map((f) =>
            sx(h.li.key(f.title), styles.featureRow).children(
              sx(h.span, styles.featureIcon).children(Icon(h, { name: f.icon, size: 18 })),
              h.div.children(
                sx(h.p, styles.featureTitle).children(f.title),
                sx(h.p, styles.featureBody).children(f.body),
              ),
            )
          ),
        ),
        sx(h.div, styles.preview).attr("aria-hidden", "true").children(
          sx(h.div, styles.previewHead).children(
            sx(h.p, styles.previewTitle).children("All systems operational"),
            sx(h.span, styles.previewWindow).children("last 7 days"),
          ),
          sx(h.ul, styles.previewRows).children(
            sx(h.li, styles.previewRow).children(sx(h.span, styles.previewName).children("Shop checkout"), StatusBadge(h, "up")),
            sx(h.li, styles.previewRow).children(sx(h.span, styles.previewName).children("Marketing site"), StatusBadge(h, "up")),
          ),
        ),
      ),
      sx(h.main, styles.auth).children(
        sx(h.div, styles.authInner).children(
          sx(h.h2, styles.authTitle).children(isLogin ? "Welcome back" : "Create your account"),
          sx(h.p, styles.authSub).children(
            isLogin ? "Log in to check on your monitors." : "Start monitoring in under a minute. No credit card required.",
          ),
          isLogin
            ? LoginForm(h, {
              pending,
              ...(error !== undefined ? { error } : {}),
              onSubmit: ({ email, password }) => AuthPageMessage.SubmittedLogin({ email, password }),
            })
            : SignupForm(h, {
              pending,
              ...(error !== undefined ? { error } : {}),
              onSubmit: ({ name, email, password }) => AuthPageMessage.SubmittedSignup({ name, email, password }),
            }),
          sx(h.p, styles.switcher).children(
            isLogin
              ? [
                "No account yet? ",
                sx(h.button.attr("type", "button"), styles.switcherButton)
                  .on("click", AuthPageMessage.SelectedView({ view: "signup" })).children("Create one"),
              ]
              : [
                "Already have an account? ",
                sx(h.button.attr("type", "button"), styles.switcherButton)
                  .on("click", AuthPageMessage.SelectedView({ view: "login" })).children("Log in"),
              ],
          ),
          sx(h.p, styles.finePrint).children("Your session is protected with secure, http-only cookies."),
        ),
      ),
    )
  },
})

export const AuthPage = Component.provide(AuthPageBase, [SignIn.layer, SignUp.layer, Session.layer])
