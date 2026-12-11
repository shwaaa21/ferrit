import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import * as stylex from "@stylexjs/stylex"
import { AppRoute } from "../routes.ts"
import { describeAction, parseAutoTestScript } from "../../domain/autotest/parseAutoTestScript.ts"
import { sx } from "../sx.ts"
import { tokens } from "../tokens.stylex.ts"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../components/ui/card.ts"
import { Button } from "../components/ui/button.ts"
import { Icon } from "../components/icons.ts"
import { fieldStyles } from "../components/fieldStyles.ts"

// The /demo playground: the same parser the server uses, its describe-back
// output, and a real (static, same-origin) shop to click through. It runs
// nothing on the server: a real run needs an account, so anonymous visitors
// can't use Ferrit's browsers (cost and abuse; see ADR-021).

/** The playground's starting script, opening the demo shop. */
export const demoStarterScript = (shopUrl: string): string =>
  [
    "# Find a running shoe",
    `Go to ${shopUrl}`,
    'Type "running shoe" into "Search"',
    'Click "Search"',
    'Click "Running shoe"',
    'Select "UK 9" from "Size"',
    'Click "Add to basket"',
    'Expect to see "Added to basket"',
    "",
  ].join("\n")

/** The same-origin address of the demo shop in a browser. */
export const demoShopUrl = (): string =>
  typeof window === "undefined"
    ? "https://demo.ferrit.dev/demo/shop/index.html"
    : `${window.location.origin}/demo/shop/index.html`

const styles = stylex.create({
  root: { minHeight: "100svh", backgroundColor: tokens.bg, color: tokens.fg, fontFamily: tokens.fontSans },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 16,
    paddingLeft: 24,
    paddingRight: 24,
    paddingTop: 18,
    paddingBottom: 18,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.border,
  },
  brandRow: { display: "flex", alignItems: "center", gap: 10, textDecorationLine: "none", color: tokens.fg },
  logoMark: { display: "flex", alignItems: "center", justifyContent: "center", height: 32, width: 32, borderRadius: tokens.radiusSm, backgroundColor: tokens.accent, color: "#fff" },
  logoName: { fontSize: "1.0625rem", fontWeight: 700, letterSpacing: "-0.01em" },
  headerNav: { display: "flex", alignItems: "center", gap: 10 },
  headerLink: { fontSize: "0.875rem", fontWeight: 600, color: tokens.fg, textDecorationLine: "none", paddingLeft: 12, paddingRight: 12, paddingTop: 8, paddingBottom: 8 },
  headerCta: { display: "inline-flex", alignItems: "center", paddingLeft: 14, paddingRight: 14, paddingTop: 8, paddingBottom: 8, borderRadius: tokens.radiusSm, backgroundColor: tokens.accentSolid, color: tokens.accentFg, fontSize: "0.875rem", fontWeight: 600, textDecorationLine: "none" },
  intro: { maxWidth: 760, paddingLeft: 24, paddingRight: 24, paddingTop: 40, paddingBottom: 8 },
  eyebrow: { margin: 0, fontSize: "0.75rem", fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: tokens.accentText },
  title: { margin: 0, marginTop: 8, fontSize: { default: "2.25rem", "@media (max-width: 720px)": "1.75rem" }, lineHeight: 1.1, letterSpacing: "-0.03em", color: tokens.fg },
  subtitle: { margin: 0, marginTop: 12, fontSize: "1rem", lineHeight: 1.6, color: tokens.fgMuted },
  layout: {
    display: "grid",
    gridTemplateColumns: { default: "minmax(0, 1fr) minmax(0, 1fr)", "@media (max-width: 980px)": "minmax(0, 1fr)" },
    gap: 20,
    paddingLeft: 24,
    paddingRight: 24,
    paddingTop: 24,
    paddingBottom: 56,
    maxWidth: tokens.maxWidth,
    marginLeft: "auto",
    marginRight: "auto",
  },
  column: { display: "flex", flexDirection: "column", gap: 20, minWidth: 0 },
  textarea: { minHeight: 230, resize: "vertical", paddingTop: 10, paddingBottom: 10, lineHeight: 1.55, fontSize: "0.8125rem", tabSize: 2, whiteSpace: "pre", overflowWrap: "normal", overflowX: "auto" },
  status: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: "0.8125rem", color: tokens.fgMuted },
  ok: { color: tokens.successText, fontWeight: 600 },
  bad: { color: tokens.dangerText, fontWeight: 600 },
  issues: { margin: 0, marginTop: 10, paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 },
  issue: { display: "flex", gap: 8, fontSize: "0.8125rem", color: tokens.fg },
  lineChip: { flexShrink: 0, minWidth: 52, textAlign: "center", borderRadius: 999, paddingLeft: 6, paddingRight: 6, fontFamily: tokens.fontMono, fontSize: "0.75rem", backgroundColor: tokens.bgSubtle, color: tokens.fgMuted },
  error: { color: tokens.dangerText },
  warning: { color: tokens.warningText },
  steps: { margin: 0, marginTop: 12, paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 },
  step: { display: "flex", alignItems: "center", gap: 10, paddingLeft: 12, paddingRight: 12, paddingTop: 9, paddingBottom: 9, borderRadius: tokens.radiusSm, borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, backgroundColor: tokens.bg, color: tokens.fg, fontSize: "0.875rem" },
  currentStep: { borderColor: tokens.accent, backgroundColor: tokens.bgSubtle },
  stepNumber: { flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: 24, height: 24, borderRadius: 999, backgroundColor: tokens.bgSubtle, color: tokens.fgMuted, fontFamily: tokens.fontMono, fontSize: "0.75rem" },
  currentNumber: { backgroundColor: tokens.accentSolid, color: tokens.accentFg },
  stepText: { minWidth: 0, overflowWrap: "anywhere" },
  controls: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 14 },
  controlsLabel: { fontSize: "0.8125rem", color: tokens.fgMuted },
  iframe: { display: "block", width: "100%", height: 430, borderWidth: 1, borderStyle: "solid", borderColor: tokens.border, borderRadius: tokens.radiusSm, backgroundColor: "#fff" },
  footnote: { margin: 0, marginTop: 10, fontSize: "0.8125rem", lineHeight: 1.5, color: tokens.fgMuted },
  runRow: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginTop: 4 },
  keepNote: { margin: 0, fontSize: "0.8125rem", lineHeight: 1.5, color: tokens.fgMuted },
})

export const DemoPageMessage = UiSchema.TaggedEnum({
  UpdatedScript: { value: Schema.String },
  MovedStep: { delta: Schema.Number },
})

export type DemoPageMessage = typeof DemoPageMessage.Type

export const DemoPageProps = Schema.Struct({
  /** The demo shop's address; the starter script opens it. */
  shopUrl: Schema.String,
  /** Signed-in visitors are sent to make a real auto test instead of to sign up. */
  signedIn: Schema.optionalKey(Schema.Boolean),
})

const clamp = (index: number, length: number): number => length === 0 ? 0 : Math.min(Math.max(index, 0), length - 1)

const withoutLinePrefix = (message: string): string => message.replace(/^Line \d+:\s*/, "")

export const DemoPage = Html.component({
  name: "DemoPage",
  props: DemoPageProps,
  model: Schema.Struct({
    script: Schema.String,
    current: Schema.Number,
  }),
  message: DemoPageMessage,
}).make({
  init: ($) => ({
    script: demoStarterScript($.props.shopUrl),
    current: 0,
  }),
  update: {
    // A new script starts the walkthrough again at the top.
    UpdatedScript: ($, { value }) => $.evolve({ script: value, current: 0 }),
    MovedStep: ($, { delta }) => {
      const parsed = parseAutoTestScript($.model.script)
      const count = parsed.script.steps.reduce((total, step) => total + step.actions.length, 0)
      return $.evolve({ current: clamp($.model.current + delta, count) })
    },
  },
  view: (h, model) => {
    const parsed = parseAutoTestScript(model.script)
    const actions = parsed.script.steps.flatMap((step) =>
      step.actions.map((action) => ({
        line: action.line,
        title: step.title,
        description: describeAction(action),
      }))
    )
    const errors = parsed.issues.filter((issue) => issue.severity === "error").length
    const current = clamp(model.current, actions.length)
    // Read from props on every render: App mounts the playground before the
    // session has loaded, and a copy in the Model would never catch up.
    const signedIn = h.props.signedIn === true

    return sx(h.div, styles.root).children(
      sx(h.header, styles.header).children(
        sx(h.a.attr("href", signedIn ? AppRoute.Overview.href() : AppRoute.Demo.href()), styles.brandRow).children(
          sx(h.span, styles.logoMark).children(Icon(h, { name: "Activity", size: 18 })),
          sx(h.span, styles.logoName).children("Ferrit"),
        ),
        sx(h.nav.attr("aria-label", "Account"), styles.headerNav).children(
          signedIn
            ? sx(h.a.attr("href", AppRoute.Overview.href()), styles.headerCta).children("Open Ferrit")
            : [
              sx(h.a.attr("href", AppRoute.Login.href()), styles.headerLink).children("Log in"),
              sx(h.a.attr("href", AppRoute.Signup.href()), styles.headerCta).children("Create account"),
            ],
        ),
      ),
      sx(h.section, styles.intro).children(
        sx(h.p, styles.eyebrow).children("Live playground"),
        sx(h.h1, styles.title).children("Write an auto test. Watch it play back."),
        sx(h.p, styles.subtitle).children(
          "Ferrit reads a test written in plain English and turns each line into a step a real browser performs. Type below, step through the plan, and try the same flow in the pretend shop.",
        ),
      ),
      sx(h.main, styles.layout).children(
        sx(h.div, styles.column).children(
          Card(h).children(
            CardHeader(h).children(
              CardTitle(h).children("1. Describe the flow"),
              CardDescription(h).children("One action per line. The parser is the same one Ferrit runs on the server."),
            ),
            CardContent(h).children(
              sx(
                h.textarea
                  .attr("aria-label", "Demo script")
                  .attr("spellcheck", "false")
                  .attr("autocapitalize", "off")
                  .attr("autocomplete", "off")
                  .value(model.script)
                  .on("input", (payload) => DemoPageMessage.UpdatedScript({ value: payload.value })),
                fieldStyles.input,
                fieldStyles.inputMono,
                styles.textarea,
              ),
              sx(h.div.attr("aria-live", "polite"), styles.status).children(
                errors === 0
                  ? sx(h.span, styles.ok).children("✓ Script looks good")
                  : sx(h.span, styles.bad).children(`${errors} ${errors === 1 ? "problem" : "problems"} to fix`),
                h.span.children(`${actions.length} ${actions.length === 1 ? "action" : "actions"}`),
              ),
              parsed.issues.length === 0 ? null : sx(h.ul.attr("aria-label", "Script problems"), styles.issues).children(
                ...parsed.issues.map((issue, index) =>
                  sx(h.li.key(`${issue.line}-${index}`), styles.issue).children(
                    sx(h.span, styles.lineChip).children(`line ${issue.line}`),
                    sx(h.span, issue.severity === "error" ? styles.error : styles.warning).children(withoutLinePrefix(issue.message)),
                  )
                ),
              ),
            ),
          ),
        ),
        sx(h.div, styles.column).children(
          Card(h).children(
            CardHeader(h).children(
              CardTitle(h).children("2. Read it back"),
              CardDescription(h).children("What Ferrit understood, in the same plain English. Step through it, then follow along in the shop."),
            ),
            CardContent(h).children(
              sx(h.ol.attr("aria-label", "Auto test steps"), styles.steps).children(
                ...actions.map((action, index) =>
                  sx(h.li.key(`${action.line}-${index}`), styles.step, index === current ? styles.currentStep : null)
                    .attr("aria-current", index === current ? "step" : undefined)
                    .children(
                      sx(h.span, styles.stepNumber, index === current ? styles.currentNumber : null).children(String(index + 1)),
                      sx(h.span, styles.stepText).children(action.description),
                    )
                ),
              ),
              sx(h.div, styles.controls).children(
                Button(h, { type: "button", variant: "ghost", disabled: current === 0 })
                  .on("click", DemoPageMessage.MovedStep({ delta: -1 })).children("Previous"),
                sx(h.span, styles.controlsLabel).children(actions.length === 0 ? "No steps yet" : `Step ${current + 1} of ${actions.length}`),
                Button(h, { type: "button", variant: "ghost", disabled: current >= actions.length - 1 })
                  .on("click", DemoPageMessage.MovedStep({ delta: 1 })).children("Next"),
              ),
            ),
          ),
          Card(h).children(
            CardHeader(h).children(
              CardTitle(h).children("3. Run it for real"),
              CardDescription(h).children(
                "Ferrit runs auto tests in real browsers on its servers, on a schedule, and tells you the minute one fails.",
              ),
            ),
            CardContent(h).children(
              sx(h.div, styles.runRow).children(
                signedIn
                  ? [
                    sx(h.a.attr("href", AppRoute.NewAutoTest.href()), styles.headerCta).children("New auto test"),
                    sx(h.p, styles.keepNote).children("Paste your script there to run it on your own site."),
                  ]
                  : [
                    sx(h.a.attr("href", AppRoute.Signup.href()), styles.headerCta).children("Create an account to run it"),
                    sx(h.a.attr("href", AppRoute.Login.href()), styles.headerLink).children("Log in"),
                    sx(h.p, styles.keepNote).children("It's free to start. Copy your script first: you can paste it into a new auto test."),
                  ],
              ),
            ),
          ),
          Card(h).children(
            CardHeader(h).children(
              CardTitle(h).children("4. Try it in the shop"),
              CardDescription(h).children("A pretend shop, right here. Search for a running shoe, pick a size, add it to the basket."),
            ),
            CardContent(h).children(
              sx(h.iframe.attr("src", "/demo/shop/index.html").attr("title", "Demo shop"), styles.iframe),
              sx(h.p, styles.footnote).children(
                "This preview only shows the shop. Ferrit runs real auto tests in its own browsers, so you don't have to leave a tab open.",
              ),
            ),
          ),
        ),
      ),
    )
  },
})
