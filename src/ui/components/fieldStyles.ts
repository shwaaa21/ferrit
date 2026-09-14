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
    fontSize: 14,
    color: tokens.fg,
  },
  input: {
    height: 36,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    backgroundColor: tokens.bg,
    color: tokens.fg,
    paddingLeft: 12,
    paddingRight: 12,
    fontSize: 14,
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
    height: 36,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.border,
    backgroundColor: tokens.bg,
    color: tokens.fg,
    paddingLeft: 12,
    paddingRight: 12,
    fontSize: 14,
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
    fontSize: 14,
    color: tokens.statusDown,
  },
})
