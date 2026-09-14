import * as React from "react"
import * as stylex from "@stylexjs/stylex"
import type { StyleXStyles } from "@stylexjs/stylex"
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
    fontSize: 16,
    fontWeight: 600,
    lineHeight: 1,
    letterSpacing: "-0.01em",
    color: tokens.fg,
    fontFamily: tokens.fontSans,
  },
  description: {
    margin: 0,
    fontSize: 14,
    color: tokens.fgMuted,
  },
  content: {
    paddingLeft: 24,
    paddingRight: 24,
    paddingTop: 0,
    paddingBottom: 24,
  },
})

type DivProps = Omit<React.HTMLAttributes<HTMLDivElement>, "className" | "style"> & {
  readonly style?: StyleXStyles
}

export const Card = React.forwardRef<HTMLDivElement, DivProps>(
  ({ style, ...props }, ref) => (
    <div ref={ref} {...stylex.props(styles.card, style)} {...props} />
  ),
)
Card.displayName = "Card"

export const CardHeader = React.forwardRef<HTMLDivElement, DivProps>(
  ({ style, ...props }, ref) => (
    <div ref={ref} {...stylex.props(styles.header, style)} {...props} />
  ),
)
CardHeader.displayName = "CardHeader"

export const CardTitle = React.forwardRef<HTMLParagraphElement, Omit<React.HTMLAttributes<HTMLHeadingElement>, "className" | "style"> & { readonly style?: StyleXStyles }>(
  ({ style, ...props }, ref) => (
    <h3 ref={ref} {...stylex.props(styles.title, style)} {...props} />
  ),
)
CardTitle.displayName = "CardTitle"

export const CardDescription = React.forwardRef<HTMLParagraphElement, DivProps>(
  ({ style, ...props }, ref) => (
    <p ref={ref} {...stylex.props(styles.description, style)} {...props} />
  ),
)
CardDescription.displayName = "CardDescription"

export const CardContent = React.forwardRef<HTMLDivElement, DivProps>(
  ({ style, ...props }, ref) => (
    <div ref={ref} {...stylex.props(styles.content, style)} {...props} />
  ),
)
CardContent.displayName = "CardContent"
