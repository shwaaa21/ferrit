import * as stylex from "@stylexjs/stylex"
import { tokens } from "../tokens.stylex.ts"

// Shared form primitives (replaces the repeated Tailwind
// `h-9 rounded-md border px-3` field classes).
export const fieldStyles = stylex.create({
  form: {
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  label: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    fontSize: "0.875rem",
    color: tokens.fg,
  },
  input: {
    minHeight: 36,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: tokens.border, ":user-invalid": tokens.statusDown },
    backgroundColor: tokens.bg,
    color: tokens.fg,
    paddingLeft: 12,
    paddingRight: 12,
    fontSize: "0.875rem",
    fontFamily: tokens.fontSans,
    ":focus": {
      outlineWidth: 2,
      outlineStyle: "solid",
      outlineColor: tokens.accent,
      outlineOffset: 0,
    },
  },
  inputMono: {
    fontFamily: tokens.fontMono,
  },
  select: {
    minHeight: 36,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: tokens.border, ":user-invalid": tokens.statusDown },
    backgroundColor: tokens.bg,
    color: tokens.fg,
    paddingLeft: 12,
    paddingRight: 12,
    fontSize: "0.875rem",
    fontFamily: tokens.fontSans,
    ":focus": {
      outlineWidth: 2,
      outlineStyle: "solid",
      outlineColor: tokens.accent,
      outlineOffset: 0,
    },
  },
  error: {
    margin: 0,
    fontSize: "0.875rem",
    color: tokens.dangerText,
  },
})
