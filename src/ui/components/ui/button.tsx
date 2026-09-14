import * as React from "react"
import * as stylex from "@stylexjs/stylex"
import type { StyleXStyles } from "@stylexjs/stylex"
import { tokens } from "../../tokens.stylex.ts"

const styles = stylex.create({
  base: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    whiteSpace: "nowrap",
    borderRadius: tokens.radiusSm,
    fontSize: 14,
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
    backgroundColor: tokens.accent,
    color: tokens.accentFg,
    boxShadow: tokens.shadowSm,
    ":hover": {
      opacity: 0.9,
    },
  },
  outline: {
    borderColor: tokens.border,
    backgroundColor: "transparent",
    color: tokens.fg,
    ":hover": {
      backgroundColor: tokens.bgSubtle,
    },
  },
  ghost: {
    backgroundColor: "transparent",
    color: tokens.fg,
    ":hover": {
      backgroundColor: tokens.bgSubtle,
    },
  },
  subtle: {
    backgroundColor: tokens.bgSubtle,
    color: tokens.fg,
    ":hover": {
      backgroundColor: tokens.border,
    },
  },
  sizeDefault: {
    minHeight: 36,
    paddingLeft: 16,
    paddingRight: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  sizeSm: {
    minHeight: 32,
    paddingLeft: 12,
    paddingRight: 12,
    fontSize: 12,
  },
  sizeLg: {
    minHeight: 40,
    paddingLeft: 24,
    paddingRight: 24,
  },
  sizeIcon: {
    minHeight: 36,
    width: 36,
    paddingLeft: 0,
    paddingRight: 0,
  },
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

export interface ButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "className" | "style"> {
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  readonly style?: StyleXStyles
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant = "default", size = "default", style, type = "button", ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        {...stylex.props(styles.base, variantStyles[variant], sizeStyles[size], style)}
        {...props}
      />
    )
  },
)
Button.displayName = "Button"
