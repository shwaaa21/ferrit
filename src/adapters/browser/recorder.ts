import type { Locator, Page } from "playwright"
import type { RecordedStep, RecorderInput } from "../../application/autotest/BrowserRunner.ts"
import type { Action, Target } from "../../domain/autotest/AutoTestScript.ts"
import { describeAction } from "../../domain/autotest/parseAutoTestScript.ts"
import { secretNameFor, targetFromFacts, type ElementFacts } from "../../domain/autotest/recordedTarget.ts"
import type { Engine } from "./runAutoTest.ts"
import { resolveTarget, type Purpose } from "./targets.ts"

// The recorder (docs/auto-tests.md §6.3) on top of the runner's engine. Each
// click or keystroke from the person is turned into a script line by the
// element's accessible role and name, checked to find that same element, and
// then performed through the engine, so every recorded line has already run
// exactly as it will on replay. Password fields become {{secret.NAME}}.

const MARK = "data-ferrit-rec"

interface Found {
  readonly marker: string
  readonly tag: string
  readonly type: string | null
  readonly checked: boolean
  readonly editable: boolean
  readonly options?: ReadonlyArray<string>
  readonly css?: string
}

/**
 * Marks the element under a point (or in focus) and reports what it is. Runs
 * in the page, so it's plain JavaScript in a string: the server's TypeScript
 * has no DOM types.
 */
const MARK_ELEMENT = String.raw`({ where, marker, mark }) => {
  const interactive = 'a[href],button,input,select,textarea,summary,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="tab"],[role="option"],[role="menuitem"],[role="switch"],[contenteditable="true"],label,[onclick]'
  const start = where === "focused" ? document.activeElement : document.elementFromPoint(where.x, where.y)
  if (start === null || start === document.body || start === document.documentElement) return null
  let element = start.closest(interactive) || start
  if (element instanceof HTMLLabelElement && element.control !== null) element = element.control
  document.querySelectorAll("[" + mark + "]").forEach((e) => e.removeAttribute(mark))
  element.setAttribute(mark, marker)
  const plainId = (id) => id !== "" && /^[A-Za-z][\w-]*$/.test(id)
  const unique = (selector) => {
    try { return document.querySelectorAll(selector).length === 1 ? selector : undefined } catch { return undefined }
  }
  const cssFor = (e) => {
    if (plainId(e.id) && unique("#" + e.id)) return "#" + e.id
    for (const attribute of ["data-test", "data-testid", "data-qa", "data-cy", "name", "aria-label"]) {
      const value = e.getAttribute(attribute)
      if (value && !value.includes('"')) {
        const found = unique(e.tagName.toLowerCase() + "[" + attribute + '="' + value + '"]')
        if (found) return found
      }
    }
    // A short structural path, from the nearest ancestor with an id.
    const parts = []
    let node = e
    while (node && node !== document.body && parts.length < 5) {
      const parent = node.parentElement
      if (node !== e && plainId(node.id)) { parts.unshift("#" + node.id); break }
      const tag = node.tagName.toLowerCase()
      const same = parent ? [...parent.children].filter((c) => c.tagName === node.tagName) : []
      parts.unshift(same.length > 1 ? tag + ":nth-of-type(" + (same.indexOf(node) + 1) + ")" : tag)
      node = parent
    }
    return unique(parts.join(" > "))
  }
  const css = cssFor(element)
  const noText = ["checkbox", "radio", "button", "submit", "reset", "image", "file", "range", "color"]
  return {
    marker,
    tag: element.tagName,
    type: element.getAttribute("type"),
    checked: "checked" in element ? Boolean(element.checked) : element.getAttribute("aria-checked") === "true",
    editable: (element.tagName === "INPUT" && !noText.includes(element.type)) || element.tagName === "TEXTAREA" || element.isContentEditable === true,
    ...(element instanceof HTMLSelectElement ? { options: [...element.options].map((o) => (o.label || o.text).trim()) } : {}),
    ...(css === undefined ? {} : { css }),
  }
}`

const markElement = (page: Page, where: { readonly x: number; readonly y: number } | "focused", marker: string): Promise<Found | null> =>
  page.evaluate(`(${MARK_ELEMENT})(${JSON.stringify({ where, marker, mark: MARK })})`) as Promise<Found | null>

type AriaRole = Parameters<Page["getByRole"]>[0]

/** Role and name from the element's own accessibility snapshot line, e.g. `- button "Add to basket"`. */
const roleAndName = async (locator: Locator): Promise<{ readonly role?: string; readonly name?: string }> => {
  const snapshot = await locator.ariaSnapshot({ timeout: 2_000 }).catch(() => "")
  const match = /^-\s+([\w-]+)(?:\s+"((?:[^"\\]|\\.)*)")?/.exec(snapshot.trim())
  if (match === null) return {}
  return { role: match[1] as string, ...(match[2] === undefined ? {} : { name: match[2].replace(/\\(.)/g, "$1") }) }
}

/** Which of the visible elements with this role and name is ours. */
const positionAmong = async (page: Page, role: string | undefined, name: string, marker: string): Promise<{ readonly index: number; readonly count: number }> => {
  const candidates = (role !== undefined && role !== "generic" && role !== "paragraph" && role !== "text"
    ? page.getByRole(role as AriaRole, { name, exact: true })
    : page.getByText(name, { exact: true })).filter({ visible: true })
  return candidates.evaluateAll((elements, [mark, id]) => {
    const index = elements.findIndex((e) => e.getAttribute(mark) === id || e.querySelector(`[${mark}="${id}"]`) !== null || e.closest(`[${mark}="${id}"]`) !== null)
    return { index, count: index < 0 ? 0 : elements.length }
  }, [MARK, marker] as const).catch(() => ({ index: -1, count: 0 }))
}

/** True when the engine would find our element for this target: then the line replays as recorded. */
const resolvesToMarked = async (page: Page, target: Target, purpose: Purpose, marker: string): Promise<boolean> => {
  const resolution = await resolveTarget(page, target, purpose, 1_500, "").catch(() => undefined)
  if (resolution?.found !== true) return false
  return resolution.locator.evaluate((e, [mark, id]) => e.getAttribute(mark) === id || e.closest(`[${mark}="${id}"]`) !== null, [MARK, marker] as const).catch(() => false)
}

export interface Recorder {
  readonly record: (input: RecorderInput) => Promise<RecordedStep>
  /** A JPEG of the viewport, for streaming into Ferrit. */
  readonly frame: () => Promise<Uint8Array | undefined>
  readonly viewport: () => { readonly width: number; readonly height: number }
}

export const makeRecorder = (engine: Engine): Recorder => {
  let counter = 0
  let line = 1
  /** The dropdown clicked last, for the option chosen next. */
  let lastSelect: Target | undefined

  /** The target for the marked element, verified to resolve back to it. */
  const targetFor = async (found: Found, purpose: Purpose): Promise<Target | undefined> => {
    const page = engine.page()
    const locator = page.locator(`[${MARK}="${found.marker}"]`)
    const { role, name } = await roleAndName(locator)
    const position = name === undefined ? { index: -1, count: 0 } : await positionAmong(page, role, name, found.marker)
    const facts: ElementFacts = {
      ...(role === undefined ? {} : { role }),
      ...(name === undefined ? {} : { name }),
      ...(position.index < 0 ? {} : { index: position.index }),
      count: position.count,
      ...(found.css === undefined ? {} : { css: found.css }),
    }
    const byName = targetFromFacts(facts)
    if (byName !== undefined && await resolvesToMarked(page, byName, purpose, found.marker)) return byName
    // The name finds something else: pin it by selector, keep the name to explain it.
    if (found.css === undefined) return undefined
    const pinned = targetFromFacts({ ...facts, count: 0 })
    return pinned !== undefined && await resolvesToMarked(page, pinned, purpose, found.marker) ? pinned : { _tag: "Css", selector: found.css }
  }

  const run = async (action: Action, extra: Partial<RecordedStep> = {}): Promise<RecordedStep> => {
    const result = await engine.runAction(action)
    line++
    return result.status === "passed"
      ? { status: "passed", line: describeAction(action), notes: result.notes, ...extra }
      : { status: "failed", line: describeAction(action), notes: result.notes, error: result.error ?? "it failed.", ...extra }
  }

  const noTarget: RecordedStep = { status: "failed", notes: [], error: "Couldn't find a way to name that element. Try clicking its text or label." }

  return {
    viewport: () => engine.page().viewportSize() ?? { width: 1366, height: 768 },
    frame: () => engine.page().screenshot({ type: "jpeg", quality: 60, timeout: 5_000 }).catch(() => undefined),
    record: async (input) => {
      const page = engine.page()
      switch (input._tag) {
        case "GoTo":
          return run({ _tag: "GoTo", url: input.url, line })
        case "Press":
          return run({ _tag: "Press", key: input.key, line })
        case "Click": {
          const found = await markElement(page, { x: input.x, y: input.y }, `m${++counter}`)
          if (found === null) return { status: "ignored", notes: ["Nothing to click there."] }
          if (found.options !== undefined) {
            const target = await targetFor(found, "select")
            if (target === undefined) return noTarget
            lastSelect = target
            return { status: "ignored", notes: ["Choose an option."], selectOptions: found.options }
          }
          if (found.editable) {
            // Clicking into a field only focuses it; typing records the line.
            await page.locator(`[${MARK}="${found.marker}"]`).focus().catch(() => undefined)
            return { status: "ignored", notes: ["Now type into this field."] }
          }
          const isToggle = found.type === "checkbox" || found.type === "radio"
          const target = await targetFor(found, isToggle ? "check" : "click")
          if (target === undefined) return noTarget
          if (found.type === "checkbox") return run({ _tag: "SetChecked", target, checked: !found.checked, line })
          return run({ _tag: "Click", target, clicks: 1, button: "left", line })
        }
        case "Select": {
          if (lastSelect === undefined) return { status: "failed", notes: [], error: "Click the dropdown first." }
          return run({ _tag: "Select", option: input.option, target: lastSelect, line })
        }
        case "Type": {
          const found = await markElement(page, "focused", `m${++counter}`)
          if (found === null || !found.editable) return { status: "failed", notes: [], error: "Click into a field first, then type." }
          const target = await targetFor(found, "fill")
          if (target === undefined) return noTarget
          if (found.type === "password") {
            // The value goes into the page now; the script gets a secret's name instead.
            const name = secretNameFor(target._tag === "Text" ? target.text : undefined)
            try {
              await page.locator(`[${MARK}="${found.marker}"]`).fill(input.text, { timeout: engine.actionTimeoutMs })
            } catch (error) {
              return { status: "failed", notes: [], error: error instanceof Error ? error.message.split("\n")[0] ?? "Couldn't type." : "Couldn't type." }
            }
            line++
            return { status: "passed", line: describeAction({ _tag: "Type", text: `{{secret.${name}}}`, target, line }), notes: [], secret: { name } }
          }
          return run({ _tag: "Type", text: input.text, target, line })
        }
      }
    },
  }
}
