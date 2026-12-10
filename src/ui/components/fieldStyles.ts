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
    // The native arrow ignores padding and sits hard against the right edge,
    // so draw our own chevron, inset like the text, and keep text clear of
    // it. Forced-colour modes get the native arrow back (it follows the
    // system colours; ours wouldn't).
    appearance: { default: "none", "@media (forced-colors: active)": "auto" },
    backgroundImage: {
      // A chevron in the muted text grey; a background image can't use currentColor.
      default: 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27%2371717a%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Cpath%20d%3D%27m6%209%206%206%206-6%27%2F%3E%3C%2Fsvg%3E")',
      "@media (prefers-color-scheme: dark)": 'url("data:image/svg+xml,%3Csvg%20xmlns%3D%27http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%27%20viewBox%3D%270%200%2024%2024%27%20fill%3D%27none%27%20stroke%3D%27%23a1a1aa%27%20stroke-width%3D%272%27%20stroke-linecap%3D%27round%27%20stroke-linejoin%3D%27round%27%3E%3Cpath%20d%3D%27m6%209%206%206%206-6%27%2F%3E%3C%2Fsvg%3E")',
      "@media (forced-colors: active)": "none",
    },
    backgroundRepeat: "no-repeat",
    backgroundPosition: "right 12px center",
    backgroundSize: "16px 16px",
    minHeight: 36,
    borderRadius: 6,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: tokens.border, ":user-invalid": tokens.statusDown },
    backgroundColor: tokens.bg,
    color: tokens.fg,
    paddingLeft: 12,
    fontSize: "0.875rem",
    fontFamily: tokens.fontSans,
    paddingInlineEnd: 36,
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
