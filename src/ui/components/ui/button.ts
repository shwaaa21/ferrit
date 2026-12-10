import type { Html } from "@effect/ui/html"
import type { StyleXStyles } from "@stylexjs/stylex"
import * as stylex from "@stylexjs/stylex"
import { sx } from "../../sx.ts"
import { tokens } from "../../tokens.stylex.ts"

const styles = stylex.create({
  base: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    whiteSpace: "nowrap",
    borderRadius: tokens.radiusSm,
    fontSize: "0.875rem",
    fontWeight: 500,
    fontFamily: tokens.fontSans,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    cursor: "pointer",
    transitionProperty: "background-color, opacity, box-shadow",
    transitionDuration: "0.15s",
    ":focus-visible": {
      outlineWidth: 2,
      outlineStyle: "solid",
      outlineColor: tokens.accent,
      outlineOffset: 2,
    },
    ":disabled": {
      opacity: 0.5,
      pointerEvents: "none",
    },
  },
  default: {
    backgroundColor: { default: tokens.accentSolid, ":hover": tokens.accentSolidHover },
    color: tokens.accentFg,
    boxShadow: tokens.shadowSm,
  },
  outline: {
    borderColor: tokens.border,
    backgroundColor: "transparent",
    color: tokens.fg,
    ":hover": { backgroundColor: tokens.bgSubtle },
  },
  ghost: {
    backgroundColor: "transparent",
    color: tokens.fg,
    ":hover": { backgroundColor: tokens.bgSubtle },
  },
  subtle: {
    backgroundColor: tokens.bgSubtle,
    color: tokens.fg,
    ":hover": { backgroundColor: tokens.border },
  },
  link: { textDecoration: "none" },
  sizeDefault: { minHeight: 36, paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8 },
  sizeSm: { minHeight: 32, paddingLeft: 12, paddingRight: 12, fontSize: "0.75rem" },
  sizeLg: { minHeight: 40, paddingLeft: 24, paddingRight: 24 },
  sizeIcon: { minHeight: 36, width: 36, paddingLeft: 0, paddingRight: 0 },
})

export type ButtonVariant = "default" | "outline" | "ghost" | "subtle"
export type ButtonSize = "default" | "sm" | "lg" | "icon"

const variantStyles: Record<ButtonVariant, StyleXStyles> = {
  default: styles.default,
  outline: styles.outline,
  ghost: styles.ghost,
  subtle: styles.subtle,
}

const sizeStyles: Record<ButtonSize, StyleXStyles> = {
  default: styles.sizeDefault,
  sm: styles.sizeSm,
  lg: styles.sizeLg,
  icon: styles.sizeIcon,
}

export interface ButtonOptions {
  readonly variant?: ButtonVariant | undefined
  readonly size?: ButtonSize | undefined
  readonly style?: StyleXStyles | undefined
  readonly type?: "button" | "submit" | "reset" | undefined
  readonly disabled?: boolean | undefined
}

/** A link styled as a Button, for an action that opens a page. */
export const ButtonLink = <M>(h: Html.H<M>, options: {
  readonly href: string
  readonly variant?: ButtonVariant | undefined
  readonly size?: ButtonSize | undefined
}) =>
  sx(
    h.a.attr("href", options.href),
    styles.base,
    styles.link,
    variantStyles[options.variant ?? "default"],
    sizeStyles[options.size ?? "default"],
  )

export const Button = <M>(h: Html.H<M>, options: ButtonOptions = {}) => {
  const {
    variant = "default",
    size = "default",
    style,
    type = "button",
    disabled = false,
  } = options
  return sx(
    h.button.attr("type", type).disabled(disabled),
    styles.base,
    variantStyles[variant],
    sizeStyles[size],
    style ?? null,
  )
}
