import type { Target, TargetKind } from "./AutoTestScript.ts"

// The recorder (docs/auto-tests.md §6.3) writes each element the way a person
// would describe it: its accessible role and name (`the button "Add to
// basket"`), with an ordinal when several match, and a selector only when the
// element has no usable name. Pure: the browser side supplies what it found.

/** What the browser found under a click or in focus. */
export interface ElementFacts {
  /** ARIA role from the accessibility tree, e.g. `button`, `textbox`. */
  readonly role?: string
  /** Accessible name, e.g. `Add to basket`. */
  readonly name?: string
  /** Its position among visible elements matching role and name (0-based), and how many there are. */
  readonly index?: number
  readonly count?: number
  /** A selector that finds just this element, for when it has no usable name. */
  readonly css?: string
}

const KIND_BY_ROLE: Readonly<Record<string, TargetKind>> = {
  button: "button",
  link: "link",
  textbox: "field",
  searchbox: "field",
  combobox: "field",
  spinbutton: "field",
  checkbox: "checkbox",
  switch: "checkbox",
  radio: "radio",
  heading: "heading",
  img: "image",
  option: "option",
  tab: "tab",
}

/** The kind a role is written as; `any` for roles the language has no word for. */
export const kindForRole = (role: string | undefined): TargetKind => (role === undefined ? "any" : KIND_BY_ROLE[role] ?? "any")

/** A name is usable when it's short and readable: not empty, not a wall of text, no line breaks. */
const usable = (name: string | undefined): name is string =>
  name !== undefined && name.trim() !== "" && name.trim().length <= 80 && !/[\r\n]/.test(name)

/**
 * The target for an element, or undefined when it has neither a usable name
 * nor a selector. Prefers the name; adds `the second …` when several match;
 * keeps the name for readability when it must fall back to a selector.
 */
export const targetFromFacts = (facts: ElementFacts): Target | undefined => {
  const kind = kindForRole(facts.role)
  if (usable(facts.name)) {
    const text = facts.name.trim().replace(/\s+/g, " ")
    const nth = facts.count !== undefined && facts.count > 1 && facts.index !== undefined
      ? (facts.index === facts.count - 1 && facts.count > 2 ? "last" as const : facts.index)
      : undefined
    if (facts.count === 0 && facts.css !== undefined) {
      // The name doesn't find it (e.g. hidden label); pin it by selector, explain it by name.
      return { _tag: "Text", text, kind, using: { _tag: "Css", selector: facts.css } }
    }
    return { _tag: "Text", text, kind, ...(nth === undefined || nth === 0 ? {} : { nth }) }
  }
  return facts.css === undefined ? undefined : { _tag: "Css", selector: facts.css }
}

/** A secret's name from a field's label: `Password` → `PASSWORD`, `Shop PIN` → `SHOP_PIN`. */
export const secretNameFor = (label: string | undefined): string => {
  const name = (label ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "S_$1").slice(0, 40)
  return name === "" ? "PASSWORD" : name
}
