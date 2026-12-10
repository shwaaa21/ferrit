// Inline SVG icons (Lucide, ISC license). Effect UI has no React, so we
// render `h.svg` + child tags directly.

import type { Html } from "@effect/ui/html"

export interface IconNode {
  readonly tag: string
  readonly attrs: Record<string, string>
}

// Extracted from lucide-react `__iconData.node`.
export const ICONS = {
  Activity: [
    { tag: "path", attrs: { d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" } },
  ],
  ChevronsLeft: [
    { tag: "path", attrs: { d: "m11 17-5-5 5-5" } },
    { tag: "path", attrs: { d: "m18 17-5-5 5-5" } },
  ],
  ChevronsRight: [
    { tag: "path", attrs: { d: "m6 17 5-5-5-5" } },
    { tag: "path", attrs: { d: "m13 17 5-5-5-5" } },
  ],
  ChevronRight: [
    { tag: "path", attrs: { d: "m9 18 6-6-6-6" } },
  ],
  Search: [
    { tag: "path", attrs: { d: "m21 21-4.34-4.34" } },
    { tag: "circle", attrs: { cx: "11", cy: "11", r: "8" } },
  ],
  LayoutDashboard: [
    { tag: "rect", attrs: { width: "7", height: "9", x: "3", y: "3", rx: "1" } },
    { tag: "rect", attrs: { width: "7", height: "5", x: "14", y: "3", rx: "1" } },
    { tag: "rect", attrs: { width: "7", height: "9", x: "14", y: "14", rx: "1" } },
    { tag: "rect", attrs: { width: "7", height: "5", x: "3", y: "15", rx: "1" } },
  ],
  LogOut: [
    { tag: "path", attrs: { d: "m16 17 5-5-5-5" } },
    { tag: "path", attrs: { d: "M21 12H9" } },
    { tag: "path", attrs: { d: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" } },
  ],
  Menu: [
    { tag: "path", attrs: { d: "M4 12h16" } },
    { tag: "path", attrs: { d: "M4 6h16" } },
    { tag: "path", attrs: { d: "M4 18h16" } },
  ],
  Settings: [
    { tag: "path", attrs: { d: "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.042 2.34 2.34 0 0 0 0 4.815 2.34 2.34 0 0 1-2.33 4.042 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.042 2.34 2.34 0 0 0 0-4.815 2.34 2.34 0 0 1 2.33-4.042 2.34 2.34 0 0 0 3.32-1.915z" } },
    { tag: "circle", attrs: { cx: "12", cy: "12", r: "3" } },
  ],
  Users: [
    { tag: "path", attrs: { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" } },
    { tag: "path", attrs: { d: "M16 3.128a4 4 0 0 1 0 7.744" } },
    { tag: "path", attrs: { d: "M22 21v-2a4 4 0 0 0-3-3.87" } },
    { tag: "circle", attrs: { cx: "9", cy: "7", r: "4" } },
  ],
  X: [
    { tag: "path", attrs: { d: "M18 6 6 18" } },
    { tag: "path", attrs: { d: "m6 6 12 12" } },
  ],
  Bell: [
    { tag: "path", attrs: { d: "M10.268 21a2 2 0 0 0 3.464 0" } },
    { tag: "path", attrs: { d: "M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.493 18 8A6 6 0 0 0 6 8c0 4.493-1.411 5.956-2.74 7.327" } },
  ],
  ShieldCheck: [
    { tag: "path", attrs: { d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" } },
    { tag: "path", attrs: { d: "m9 12 2 2 4-4" } },
  ],
  Zap: [
    { tag: "path", attrs: { d: "M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" } },
  ],
} as const satisfies Record<string, ReadonlyArray<IconNode>>

export type IconName = keyof typeof ICONS

export interface IconProps {
  readonly name: IconName
  readonly size?: number | undefined
}

const DROP = new Set(["key", "ref"])

export const Icon = <M>(h: Html.H<M>, props: IconProps) => {
  const size = props.size ?? 16
  const nodes: ReadonlyArray<IconNode> = ICONS[props.name]
  return h.svg
    .attr("xmlns", "http://www.w3.org/2000/svg")
    .attr("viewBox", "0 0 24 24")
    .attr("width", String(size))
    .attr("height", String(size))
    .attr("fill", "none")
    .attr("stroke", "currentColor")
    .attr("stroke-width", "2")
    .attr("stroke-linecap", "round")
    .attr("stroke-linejoin", "round")
    .attr("aria-hidden", "true")
    .children(
      ...nodes.map((node, i) => {
        let el = h.el(node.tag).key(String(i))
        for (const [k, v] of Object.entries(node.attrs)) {
          if (!DROP.has(k)) el = el.attr(k, v)
        }
        return el
      }),
    )
}
