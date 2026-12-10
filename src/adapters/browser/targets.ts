import type { Locator, Page } from "playwright"
import type { Target } from "../../domain/autotest/AutoTestScript.ts"
import { closestMatch } from "../../domain/autotest/similar.ts"

// Turning a script target into a Playwright locator (docs/auto-tests.md §3.3).
// Text targets are matched by what a person sees, via accessible roles, labels
// and text: exact (ignoring case and surrounding space) before partial, and in
// a fixed order of element kinds that depends on the action.

/** What the action will do with the element; decides which kinds of element are tried for an untyped target. */
export type Purpose = "click" | "fill" | "select" | "check" | "read"

type Role = Parameters<Page["getByRole"]>[0]

interface Candidate {
  /** For notes and errors, e.g. `link`. */
  readonly kind: string
  readonly locator: Locator
}

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Matchers for a name: exact first, then partial (Playwright's non-exact match ignores case). */
const namePasses = (text: string): ReadonlyArray<string | RegExp> => [new RegExp(`^\\s*${escapeRegex(text.trim())}\\s*$`, "i"), text.trim()]

const CLICKABLE_ROLES: ReadonlyArray<Role> = ["button", "link", "menuitem", "tab", "checkbox", "radio", "option", "switch"]
const FIELD_ROLES: ReadonlyArray<Role> = ["textbox", "searchbox", "combobox", "spinbutton"]

const byRole = (page: Page, role: Role, name: string | RegExp): Candidate => ({ kind: String(role), locator: page.getByRole(role, { name }) })

/** Every way the target might be found, most likely first. */
export const candidatesFor = (page: Page, target: Target, purpose: Purpose): ReadonlyArray<Candidate> => {
  if (target._tag === "Css") return [{ kind: "css", locator: page.locator(`css=${target.selector}`) }]
  if (target._tag === "XPath") return [{ kind: "xpath", locator: page.locator(`xpath=${target.selector}`) }]
  if (target.using !== undefined) {
    const prefix = target.using._tag === "Css" ? "css" : "xpath"
    return [{ kind: prefix, locator: page.locator(`${prefix}=${target.using.selector}`) }]
  }

  const label = (name: string | RegExp): Candidate => ({ kind: "field", locator: page.getByLabel(name) })
  const placeholder = (name: string | RegExp): Candidate => ({ kind: "field", locator: page.getByPlaceholder(name) })
  const text = (name: string | RegExp): Candidate => ({ kind: "text", locator: page.getByText(name) })

  const forName = (name: string | RegExp): ReadonlyArray<Candidate> => {
    switch (target.kind) {
      case "button":
      case "link":
      case "checkbox":
      case "radio":
      case "heading":
      case "option":
      case "tab":
        return [byRole(page, target.kind, name)]
      case "field":
        return [label(name), placeholder(name), ...FIELD_ROLES.map((role) => byRole(page, role, name))]
      case "image":
        return [{ kind: "image", locator: page.getByAltText(name) }, byRole(page, "img", name)]
      case "text":
        return [text(name)]
      case "any":
        switch (purpose) {
          case "fill":
            return [label(name), placeholder(name), ...FIELD_ROLES.map((role) => byRole(page, role, name))]
          case "select":
            return [label(name), byRole(page, "combobox", name), byRole(page, "listbox", name)]
          case "check":
            return [byRole(page, "checkbox", name), byRole(page, "radio", name), byRole(page, "switch", name), label(name)]
          case "click":
          case "read":
            return [
              ...CLICKABLE_ROLES.map((role) => byRole(page, role, name)),
              label(name),
              placeholder(name),
              { kind: "image", locator: page.getByAltText(name) },
              { kind: "element", locator: page.getByTitle(name) },
              text(name),
            ]
        }
    }
  }
  return namePasses(target.text).flatMap(forName)
}

export type Resolution =
  | { readonly found: true; readonly locator: Locator; readonly notes: ReadonlyArray<string> }
  | { readonly found: false; readonly reason: "missing" | "hidden" | "too-few"; readonly count: number }

const ORDINAL_WORDS = ["first", "second", "third", "fourth", "fifth"]
const ordinal = (index: number): string => ORDINAL_WORDS[index] ?? `${index + 1}th`

/**
 * Waits (event-driven, up to `timeoutMs`) until any candidate has a visible
 * match, then picks the most likely candidate that matched and the requested
 * match within it. Records a note when several elements fit and the script
 * didn't say which.
 */
export const resolveTarget = async (page: Page, target: Target, purpose: Purpose, timeoutMs: number, label: string): Promise<Resolution> => {
  const candidates = candidatesFor(page, target, purpose)
  const visible = candidates.map((candidate) => ({ ...candidate, locator: candidate.locator.filter({ visible: true }) }))
  const any = visible.slice(1).reduce((all, candidate) => all.or(candidate.locator), (visible[0] as Candidate).locator)
  try {
    await any.first().waitFor({ state: "visible", timeout: timeoutMs })
  } catch (error) {
    if (!isTimeout(error)) throw error
    const hidden = await countAll(candidates.map((candidate) => candidate.locator))
    return { found: false, reason: hidden > 0 ? "hidden" : "missing", count: hidden }
  }

  for (const candidate of visible) {
    const count = await candidate.locator.count()
    if (count === 0) continue
    const nth = target.nth
    if (nth === "last") return { found: true, locator: candidate.locator.last(), notes: [] }
    if (nth !== undefined) {
      if (nth >= count) return { found: false, reason: "too-few", count }
      return { found: true, locator: candidate.locator.nth(nth), notes: [] }
    }
    const notes = count > 1
      ? [`${count} ${candidate.kind === "text" || candidate.kind === "element" ? "elements" : `${candidate.kind}s`} matched ${label}; used the first. Write "the second …" to pick another.`]
      : []
    return { found: true, locator: candidate.locator.first(), notes }
  }
  // Something matched a moment ago but is gone now (the page changed under us).
  return { found: false, reason: "missing", count: 0 }
}

/** True when no visible element matches the target, waiting up to `timeoutMs` for that to become so. */
export const waitUntilGone = async (page: Page, target: Target, purpose: Purpose, timeoutMs: number): Promise<boolean> => {
  const visible = candidatesFor(page, target, purpose).map((candidate) => candidate.locator.filter({ visible: true }))
  const any = visible.slice(1).reduce((all, locator) => all.or(locator), visible[0] as Locator)
  try {
    await any.first().waitFor({ state: "detached", timeout: timeoutMs })
    return true
  } catch (error) {
    if (isTimeout(error)) return false
    throw error
  }
}

const countAll = async (locators: ReadonlyArray<Locator>): Promise<number> => {
  let total = 0
  for (const locator of locators) total += await locator.count().catch(() => 0)
  return total
}

export const isTimeout = (error: unknown): boolean => error instanceof Error && error.name === "TimeoutError"

/** Visible names of buttons, links and fields, for "the closest is …" suggestions. */
export const closestVisibleName = async (page: Page, wanted: string): Promise<string | undefined> => {
  const names: Array<string> = []
  for (const role of ["button", "link", "tab", "menuitem", "heading"] as const) {
    const texts = await page.getByRole(role).filter({ visible: true }).allInnerTexts().catch(() => [])
    names.push(...texts.slice(0, 200))
  }
  const labels = await page.locator("label, [placeholder]").filter({ visible: true }).evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("placeholder") ?? element.textContent ?? "")
  ).catch(() => [] as Array<string>)
  names.push(...labels.slice(0, 200))
  return closestMatch(wanted, names)
}

/** "the second link "Read more"" style wording for an ordinal the page doesn't have. */
export const tooFewMessage = (label: string, nth: number, count: number): string =>
  `wanted the ${ordinal(nth)} ${label}, but only ${count} ${count === 1 ? "matches" : "match"} on the page.`
