import * as stylex from "@stylexjs/stylex";

// Ferrit design tokens — single source of truth for color, type, shape.
// Simplified during the Tailwind → StyleX migration: unused brand-gradient
// stops and duplicate generic status colors were dropped; semantic
// `status*` tokens cover all status UI. Dark mode follows
// `prefers-color-scheme` (the old manual `.dark` class had no JS wiring;
// add a `stylex.createTheme(tokens, …)` theme later if a toggle is needed).
export const tokens = stylex.defineVars({
  bg: {
    default: "hsl(0 0% 98%)",
    "@media (prefers-color-scheme: dark)": "hsl(240 10% 4%)",
  },
  bgSubtle: {
    default: "hsl(240 5% 96%)",
    "@media (prefers-color-scheme: dark)": "hsl(240 6% 10%)",
  },
  fg: {
    default: "hsl(240 6% 10%)",
    "@media (prefers-color-scheme: dark)": "hsl(0 0% 98%)",
  },
  fgMuted: {
    default: "hsl(240 4% 46%)",
    "@media (prefers-color-scheme: dark)": "hsl(240 5% 65%)",
  },
  border: {
    default: "hsl(240 6% 90%)",
    "@media (prefers-color-scheme: dark)": "hsl(240 4% 16%)",
  },
  accent: {
    default: "hsl(19 100% 50%)",
    "@media (prefers-color-scheme: dark)": "hsl(25 100% 62%)",
  },
  accentFg: "hsl(0 0% 100%)",
  // A deeper orange for fills behind text (buttons, badges), so white text
  // reaches 4.5:1 contrast (4.7:1); hover goes deeper still. The brand orange
  // above stays for the logo, focus outlines and other non-text accents.
  accentSolid: "hsl(19 100% 41%)",
  accentSolidHover: "hsl(19 100% 36%)",
  // Orange as text (links): deeper in light mode for 4.9:1 on the page
  // background; dark mode's brighter orange is already 8.7:1.
  accentText: {
    default: "hsl(19 100% 39%)",
    "@media (prefers-color-scheme: dark)": "hsl(25 100% 62%)",
  },
  statusUp: "hsl(160 84% 39%)",
  statusDown: "hsl(0 84% 60%)",
  statusPaused: "hsl(240 5% 65%)",
  statusPending: "hsl(38 92% 50%)",
  // Status colours as text. The status hues above are for dots, bars and
  // borders; as text on the light background they fall below 4.5:1 contrast,
  // so light mode uses darker shades of the same hues.
  dangerText: {
    default: "hsl(0 74% 42%)",
    "@media (prefers-color-scheme: dark)": "hsl(0 84% 66%)",
  },
  successText: {
    default: "hsl(160 84% 25%)",
    "@media (prefers-color-scheme: dark)": "hsl(160 70% 50%)",
  },
  warningText: {
    default: "hsl(32 95% 32%)",
    "@media (prefers-color-scheme: dark)": "hsl(38 92% 60%)",
  },
  fontSans: '"Inter", "Instrument Sans", ui-sans-serif, system-ui, sans-serif',
  fontMono: '"JetBrains Mono", ui-monospace, monospace',
  radius: "12px",
  radiusSm: "8px",
  maxWidth: "1200px",
  shadowSm: {
    default: "0 1px 2px 0 hsl(0 0% 0% / 0.05)",
    "@media (prefers-color-scheme: dark)": "0 1px 2px 0 hsl(0 0% 0% / 0.3)",
  },
  shadowMd: {
    default:
      "0 4px 6px -1px hsl(0 0% 0% / 0.1), 0 2px 4px -2px hsl(0 0% 0% / 0.1)",
    "@media (prefers-color-scheme: dark)":
      "0 4px 6px -1px hsl(0 0% 0% / 0.3), 0 2px 4px -2px hsl(0 0% 0% / 0.2)",
  },
});
