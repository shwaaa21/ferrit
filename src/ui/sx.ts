import * as stylex from "@stylexjs/stylex"
import type { Html } from "@effect/ui/html"

// Bridge: apply StyleX `stylex.props(...)` output onto an Effect UI element
// builder. StyleX emits a generated `className` plus a small inline `style`
// object for dynamic values; Effect UI exposes `.class(...)` / `.style(...)`.
// Effect UI elements all extend View.ElementBuilder; keep the loose shape to
// avoid threading Msg generics through this helper.
interface Stylable {
  class(...tokens: ReadonlyArray<string | false | null | undefined>): any
  style(style: Record<string, string | undefined>): any
  attr(name: string, value: string | undefined): any
}

export const sx = <E extends Stylable>(el: E, ...styles: ReadonlyArray<any>): E => {
  const props = stylex.props(...styles)
  let out: E = el
  if (props.className !== undefined && props.className.length > 0) {
    out = out.class(props.className)
  }
  if (props.style !== undefined) {
    const inline: Record<string, string> = {}
    for (const [key, value] of Object.entries(props.style)) {
      if (value !== null && value !== undefined) {
        inline[key] = String(value)
      }
    }
    if (Object.keys(inline).length > 0) {
      out = out.style(inline)
    }
  }
  return out
}

// Convenience for components: `H` is the app message-tagged HTML helper.
export type H<Msg = never> = Html.H<Msg>
