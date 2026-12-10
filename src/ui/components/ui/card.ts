import type { Html } from "@effect/ui/html"
import type { StyleXStyles } from "@stylexjs/stylex"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"

const styles = stylex.create({
  card: {
    borderRadius: tokens.radius,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    backgroundColor: tokens.bg,
    boxShadow: tokens.shadowSm,
  },
  header: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    paddingLeft: 24,
    paddingRight: 24,
    paddingTop: 24,
    paddingBottom: 12,
  },
  title: {
    margin: 0,
    fontSize: "1rem",
    fontWeight: 600,
    lineHeight: 1,
    letterSpacing: "-0.01em",
    color: tokens.fg,
    fontFamily: tokens.fontSans,
  },
  description: {
    margin: 0,
    fontSize: "0.875rem",
    color: tokens.fgMuted,
  },
  content: {
    paddingLeft: 24,
    paddingRight: 24,
    paddingTop: 0,
    paddingBottom: 24,
  },
})

export const Card = <M>(h: Html.H<M>, style?: StyleXStyles) => sx(h.section, styles.card, style ?? null)
export const CardHeader = <M>(h: Html.H<M>, style?: StyleXStyles) => sx(h.div, styles.header, style ?? null)
export const CardTitle = <M>(h: Html.H<M>, style?: StyleXStyles) => sx(h.h3, styles.title, style ?? null)
export const CardDescription = <M>(h: Html.H<M>, style?: StyleXStyles) =>
  sx(h.p, styles.description, style ?? null)
export const CardContent = <M>(h: Html.H<M>, style?: StyleXStyles) => sx(h.div, styles.content, style ?? null)
