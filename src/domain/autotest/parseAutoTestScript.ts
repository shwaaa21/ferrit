import type { Action, ElementState, AutoTestScript, Nth, ParseResult, ScriptIssue, Step, Target, TargetKind } from "./AutoTestScript.ts"
import { MAX_WAIT_SECONDS, RANDOM_VARIABLES } from "./AutoTestScript.ts"

// Parser for the auto test script language (docs/auto-tests.md §3).
// Line-based and forgiving: synonyms, any case, optional quotes, smart quotes.
// It never throws: every problem becomes an issue with its line number, so an
// editor can show them all while the user types.

type Parsed<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly message: string }

const ok = <A>(value: A): Parsed<A> => ({ ok: true, value })
const fail = (message: string): Parsed<never> => ({ ok: false, message })

// --- text helpers ---------------------------------------------------------------

const normalizeQuotes = (s: string): string => s.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'")

const isQuote = (c: string | undefined): c is '"' | "'" => c === '"' || c === "'"

/** Reads a quoted string at the start of `s`, with `\"`, `\'` and `\\` escapes. */
const readQuoted = (s: string): Parsed<{ readonly value: string; readonly rest: string }> => {
  const quote = s[0]
  if (!isQuote(quote)) return fail("expected a quoted value")
  let value = ""
  for (let i = 1; i < s.length; i++) {
    const c = s[i] as string
    if (c === "\\" && i + 1 < s.length) {
      value += s[i + 1]
      i++
    } else if (c === quote) {
      return ok({ value, rest: s.slice(i + 1).trim() })
    } else {
      value += c
    }
  }
  return fail("a quote isn't closed")
}

/** A whole value: quoted, or the bare text as written. */
const readWholeValue = (s: string): Parsed<string> => {
  const trimmed = s.trim()
  if (!isQuote(trimmed[0])) return ok(trimmed)
  const quoted = readQuoted(trimmed)
  if (!quoted.ok) return quoted
  return quoted.value.rest === "" ? ok(quoted.value.value) : fail(`unexpected text after the quoted value: "${quoted.value.rest}"`)
}

/** Splits `value keyword rest`: the value may be quoted, else it ends at the first keyword. */
const readValueThen = (s: string, keyword: RegExp): Parsed<{ readonly value: string; readonly rest: string } | undefined> => {
  const trimmed = s.trim()
  if (isQuote(trimmed[0])) {
    const quoted = readQuoted(trimmed)
    if (!quoted.ok) return quoted
    if (quoted.value.rest === "") return ok(undefined)
    const after = new RegExp(`^(?:${keyword.source})\\s+`, "i").exec(quoted.value.rest)
    return after === null ? ok(undefined) : ok({ value: quoted.value.value, rest: quoted.value.rest.slice(after[0].length) })
  }
  const split = new RegExp(`\\s+(?:${keyword.source})\\s+`, "i").exec(trimmed)
  if (split === null) return ok(undefined)
  return ok({ value: trimmed.slice(0, split.index).trim(), rest: trimmed.slice(split.index + split[0].length) })
}

// --- targets ----------------------------------------------------------------------

const ORDINALS: Record<string, Nth> = { first: 0, second: 1, third: 2, fourth: 3, fifth: 4, last: "last" }

const KIND_WORDS: ReadonlyArray<readonly [string, TargetKind | "css" | "xpath"]> = [
  ["text field", "field"],
  ["text box", "field"],
  ["textbox", "field"],
  ["field", "field"],
  ["input", "field"],
  ["check box", "checkbox"],
  ["checkbox", "checkbox"],
  ["radio button", "radio"],
  ["radio", "radio"],
  ["button", "button"],
  ["link", "link"],
  ["heading", "heading"],
  ["image", "image"],
  ["option", "option"],
  ["tab", "tab"],
  ["text", "text"],
  ["css", "css"],
  ["xpath", "xpath"],
]

/** "using" starts a pinned selector only when a selector kind or a quote follows, so "Sign in using Google" stays text. */
const USING_STOP = /using(?=\s+(?:css|xpath)\b|\s+["'])/

const KIND_PATTERN = KIND_WORDS.map(([word]) => word.replace(" ", "\\s+")).join("|")
const kindOf = (word: string): TargetKind | "css" | "xpath" =>
  KIND_WORDS.find(([w]) => w === word.toLowerCase().replace(/\s+/g, " "))?.[1] ?? "any"

/**
 * Reads a target from the start of `s`: `[the] [ordinal] [kind] "text" [kind]`,
 * `css "…"`, `xpath "…"`, or bare text up to the first `stop` (or the end).
 */
const readTarget = (s: string, stop?: RegExp): Parsed<{ readonly target: Target; readonly rest: string }> => {
  let rest = s.trim().replace(/^the\s+/i, "")
  let nth: Nth | undefined
  const ordinal = /^(first|second|third|fourth|fifth|last|(\d+)(?:st|nd|rd|th))\s+/i.exec(rest)
  if (ordinal !== null) {
    const n = ordinal[2]
    nth = n !== undefined ? Number(n) - 1 : ORDINALS[(ordinal[1] as string).toLowerCase()]
    rest = rest.slice(ordinal[0].length)
  }
  let kind: TargetKind | "css" | "xpath" = "any"
  const kindMatch = new RegExp(`^(${KIND_PATTERN})(?=\\s|$)\\s*`, "i").exec(rest)
  if (kindMatch !== null && rest.slice(kindMatch[0].length).trim() !== "") {
    kind = kindOf(kindMatch[1] as string)
    rest = rest.slice(kindMatch[0].length)
  }
  const withNth = <T extends object>(target: T) => (nth === undefined ? target : { ...target, nth })

  let text: string
  if (isQuote(rest[0])) {
    const quoted = readQuoted(rest)
    if (!quoted.ok) return quoted
    text = quoted.value.value
    rest = quoted.value.rest
    if (kind === "any") {
      const trailing = new RegExp(`^(${KIND_PATTERN})(?=\\s|$)\\s*`, "i").exec(rest)
      const trailingKind = trailing === null ? "any" : kindOf(trailing[1] as string)
      if (trailing !== null && trailingKind !== "css" && trailingKind !== "xpath") {
        kind = trailingKind
        rest = rest.slice(trailing[0].length)
      }
    }
  } else {
    // Bare text ends at "using css|xpath …" or at the caller's stop word.
    const stops = stop === undefined ? USING_STOP.source : `${USING_STOP.source}|${stop.source}`
    const end = new RegExp(`\\s+(?:${stops})(?=\\s|$)`, "i").exec(rest)
    text = (end === null ? rest : rest.slice(0, end.index)).trim()
    rest = end === null ? "" : rest.slice(end.index).trim()
  }

  const using = /^using(?:\s+(.*))?$/i.exec(rest)
  if (kind === "css" || kind === "xpath") {
    if (using !== null) return fail("using pins a readable name to a selector; this target is already a selector.")
    if (text.trim() === "") return fail(`the ${kind} selector is empty.`)
    return ok({ target: withNth({ _tag: kind === "css" ? "Css" : "XPath", selector: text }) as Target, rest })
  }
  if (text.trim() === "") return fail("missing target")
  if (using === null) return ok({ target: withNth({ _tag: "Text", text: text.trim(), kind }) as Target, rest })

  const selectorKind = /^(css|xpath)\s+/i.exec(using[1] ?? "")
  if (selectorKind === null) {
    return fail('say which kind of selector follows using, e.g. using css "#add" or using xpath "//button".')
  }
  const kindName = (selectorKind[1] as string).toLowerCase() as "css" | "xpath"
  const afterKind = (using[1] as string).slice(selectorKind[0].length)
  let selector: string
  if (isQuote(afterKind[0])) {
    const quoted = readQuoted(afterKind)
    if (!quoted.ok) return quoted
    selector = quoted.value.value
    rest = quoted.value.rest
  } else {
    const end = stop === undefined ? null : new RegExp(`\\s+(?:${stop.source})(?=\\s|$)`, "i").exec(afterKind)
    selector = (end === null ? afterKind : afterKind.slice(0, end.index)).trim()
    rest = end === null ? "" : afterKind.slice(end.index).trim()
  }
  if (selector.trim() === "") return fail(`the ${kindName} selector after using is empty.`)
  const pinned = { _tag: kindName === "css" ? "Css" : "XPath", selector } as const
  return ok({ target: withNth({ _tag: "Text", text: text.trim(), kind, using: pinned }) as Target, rest })
}

/** A target that must use the whole of `s`. `missing` explains an empty one. */
const readWholeTarget = (s: string, missing: string): Parsed<Target> => {
  if (s.trim() === "") return fail(missing)
  const read = readTarget(s)
  if (!read.ok) return read.message === "missing target" ? fail(missing) : read
  return read.value.rest === "" ? ok(read.value.target) : fail(`unexpected text after the target: "${read.value.rest}"`)
}

// --- keys -------------------------------------------------------------------------

const NAMED_KEYS: Record<string, string> = {
  enter: "Enter", return: "Enter", tab: "Tab", escape: "Escape", esc: "Escape", backspace: "Backspace",
  delete: "Delete", space: " ", spacebar: " ", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown",
  insert: "Insert", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft", arrowright: "ArrowRight",
  uparrow: "ArrowUp", downarrow: "ArrowDown", leftarrow: "ArrowLeft", rightarrow: "ArrowRight",
  control: "Control", ctrl: "Control", shift: "Shift", alt: "Alt", option: "Alt", meta: "Meta", cmd: "Meta", command: "Meta",
}

const normalizeKey = (written: string): Parsed<string> => {
  const parts = written.split("+").map((part) => part.trim())
  const keys: Array<string> = []
  for (const part of parts) {
    const compact = part.replace(/\s+/g, "").toLowerCase()
    const named = NAMED_KEYS[compact]
    if (named !== undefined) keys.push(named)
    else if (/^f([1-9]|1[0-2])$/.test(compact)) keys.push(compact.toUpperCase())
    else if (part.length === 1) keys.push(part)
    else return fail(`"${written}" isn't a key Ferrit knows. Try Enter, Tab, Escape, ArrowDown, or a combination like Control+A.`)
  }
  return ok(keys.join("+"))
}

// --- actions ----------------------------------------------------------------------

const STATES: ReadonlyArray<ElementState> = ["visible", "hidden", "enabled", "disabled", "checked", "unchecked"]

const EXPECT_HELP =
  'couldn\'t read this expectation. Try Expect to see "text", Expect "Basket" to contain "1", or Expect the URL to contain "/path".'

/** A `/pattern/` literal's source, or the text itself. Validates patterns. */
const readPattern = (written: string): Parsed<string> => {
  const literal = /^\/(.*)\/$/.exec(written)
  const source = literal === null ? written : (literal[1] as string)
  try {
    new RegExp(source)
    return ok(source)
  } catch (error) {
    return fail(`"${written}" isn't a valid pattern (${error instanceof Error ? error.message : "invalid"}).`)
  }
}

const parseExpectation = (body: string, line: number): Parsed<Action> => {
  const rest = body.replace(/^that\s+/i, "").trim()

  const see = /^(?:(?:i|you)\s+)?(?:to\s+)?(not\s+to\s+|to\s+not\s+|not\s+|don'?t\s+|do\s+not\s+)?see\s+(.+)$/i.exec(rest)
    ?? /^the\s+page\s+(?:to\s+)?(doesn'?t\s+|does\s+not\s+|not\s+to\s+)?(?:show|shows|contain|contains)\s+(.+)$/i.exec(rest)
  if (see !== null) {
    const text = readWholeValue(see[2] as string)
    return text.ok ? ok({ _tag: "ExpectText", text: text.value, present: see[1] === undefined, line }) : text
  }

  const title = /^the\s+(?:page\s+)?title\s+(?:to\s+)?(be|is|equals?|equal|contain|contains)\s+(.+)$/i.exec(rest)
  if (title !== null) {
    const text = readWholeValue(title[2] as string)
    if (!text.ok) return text
    return ok({ _tag: "ExpectTitle", mode: /^contain/i.test(title[1] as string) ? "contain" : "be", text: text.value, line })
  }

  const url = /^the\s+(?:page\s+)?url\s+(?:to\s+)?(be|is|equals?|equal|contain|contains|match|matches)\s+(.+)$/i.exec(rest)
  if (url !== null) {
    const verb = (url[1] as string).toLowerCase()
    if (verb.startsWith("match")) {
      const written = (url[2] as string).trim()
      const pattern = isQuote(written[0]) ? readWholeValue(written) : ok(written)
      if (!pattern.ok) return pattern
      const source = readPattern(pattern.value)
      return source.ok ? ok({ _tag: "ExpectUrl", mode: "match", text: source.value, line }) : source
    }
    const text = readWholeValue(url[2] as string)
    return text.ok ? ok({ _tag: "ExpectUrl", mode: verb.startsWith("contain") ? "contain" : "be", text: text.value, line }) : text
  }

  const read = readTarget(rest, /to|is|contains|has|equals/)
  if (!read.ok) return fail(read.message === "missing target" ? EXPECT_HELP : read.message)
  const { target, rest: tail } = read.value
  const state = /^(?:to\s+be|is)\s+(\w+)$/i.exec(tail)
  if (state !== null && STATES.includes((state[1] as string).toLowerCase() as ElementState)) {
    return ok({ _tag: "ExpectState", target, state: (state[1] as string).toLowerCase() as ElementState, line })
  }
  const contain = /^(?:to\s+contain|contains)\s+(.+)$/i.exec(tail)
  if (contain !== null) {
    const text = readWholeValue(contain[1] as string)
    return text.ok ? ok({ _tag: "ExpectTargetText", target, mode: "contain", text: text.value, line }) : text
  }
  const be = /^(?:to\s+have\s+text|has\s+text|to\s+be|is|to\s+equal|equals)\s+(.+)$/i.exec(tail)
  if (be !== null && isQuote((be[1] as string).trim()[0])) {
    const text = readWholeValue(be[1] as string)
    return text.ok ? ok({ _tag: "ExpectTargetText", target, mode: "be", text: text.value, line }) : text
  }
  return fail(EXPECT_HELP)
}

/** Parses one action line (already trimmed, quotes normalised, no trailing full stop). */
const parseAction = (raw: string, line: number): Parsed<Action> | undefined => {
  let m: RegExpExecArray | null

  if ((m = /^(?:go\s+to|open|visit|navigate\s+to)\s+(.+)$/i.exec(raw))) {
    const url = readWholeValue(m[1] as string)
    return url.ok ? ok({ _tag: "GoTo", url: url.value, line }) : url
  }
  if (/^go\s+back$/i.test(raw)) return ok({ _tag: "GoBack", line })
  if (/^go\s+forward$/i.test(raw)) return ok({ _tag: "GoForward", line })
  if (/^(?:reload|refresh)(?:\s+the\s+page)?$/i.test(raw)) return ok({ _tag: "Reload", line })

  // Expectations come before Check, so "Check that …" is an expectation.
  if ((m = /^(?:expect|verify|make\s+sure|check\s+that|assert|ensure)(?:\s+(.*))?$/i.exec(raw))) {
    return parseExpectation(m[1] ?? "", line)
  }

  if ((m = /^(double[\s-]click|right[\s-]click|click|tap)(?:\s+on)?(?:\s+(.*))?$/i.exec(raw))) {
    const verb = (m[1] as string).toLowerCase()
    const target = readWholeTarget(m[2] ?? "", 'say what to click, e.g. Click "Sign in".')
    if (!target.ok) return target
    return ok({
      _tag: "Click",
      target: target.value,
      clicks: verb.startsWith("double") ? 2 : 1,
      button: verb.startsWith("right") ? "right" : "left",
      line,
    })
  }
  if ((m = /^hover(?:\s+over)?(?:\s+(.*))?$/i.exec(raw))) {
    const target = readWholeTarget(m[1] ?? "", 'say what to hover over, e.g. Hover over "Account".')
    return target.ok ? ok({ _tag: "Hover", target: target.value, line }) : target
  }
  if ((m = /^(?:type|enter)\s+(.+)$/i.exec(raw))) {
    const split = readValueThen(m[1] as string, /into|in/)
    if (!split.ok) return split
    if (split.value === undefined) return fail('say which field to type into, e.g. Type "hello" into "Search".')
    const target = readWholeTarget(split.value.rest, 'say which field to type into, e.g. Type "hello" into "Search".')
    return target.ok ? ok({ _tag: "Type", text: split.value.value, target: target.value, line }) : target
  }
  if ((m = /^fill(?:\s+in)?\s+(.+)$/i.exec(raw))) {
    const read = readTarget(m[1] as string, /with/)
    if (!read.ok) return read
    const value = /^with\s+(.+)$/i.exec(read.value.rest)
    if (value === null) return fail('say what to fill it with, e.g. Fill "Email" with "me@example.com".')
    const text = readWholeValue(value[1] as string)
    return text.ok ? ok({ _tag: "Type", text: text.value, target: read.value.target, line }) : text
  }
  if ((m = /^clear(?:\s+(.*))?$/i.exec(raw))) {
    const target = readWholeTarget(m[1] ?? "", 'say which field to clear, e.g. Clear "Search".')
    return target.ok ? ok({ _tag: "Clear", target: target.value, line }) : target
  }
  if ((m = /^(?:select|choose)\s+(.+)$/i.exec(raw))) {
    const split = readValueThen(m[1] as string, /from|in/)
    if (!split.ok) return split
    if (split.value === undefined) return fail('say which list to choose from, e.g. Select "UK 9" from "Size".')
    const target = readWholeTarget(split.value.rest, 'say which list to choose from, e.g. Select "UK 9" from "Size".')
    return target.ok ? ok({ _tag: "Select", option: split.value.value, target: target.value, line }) : target
  }
  if ((m = /^(check|tick|uncheck|untick)(?:\s+(.*))?$/i.exec(raw))) {
    const checked = !/^un/i.test(m[1] as string)
    const target = readWholeTarget(m[2] ?? "", `say which box to ${checked ? "tick" : "untick"}, e.g. Check "Remember me".`)
    return target.ok ? ok({ _tag: "SetChecked", target: target.value, checked, line }) : target
  }
  if ((m = /^press\s+(?:the\s+)?(.+?)(?:\s+key)?$/i.exec(raw))) {
    const key = normalizeKey(m[1] as string)
    return key.ok ? ok({ _tag: "Press", key: key.value, line }) : key
  }
  if ((m = /^wait\s+(-?\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s)$/i.exec(raw))) {
    const seconds = Number(m[1])
    if (seconds <= 0) return fail("wait for more than 0 seconds.")
    if (seconds > MAX_WAIT_SECONDS) {
      return fail(`waits are capped at ${MAX_WAIT_SECONDS} seconds. To wait for something, use Wait for "Results" to appear.`)
    }
    return ok({ _tag: "WaitSeconds", seconds, line })
  }
  if ((m = /^wait\s+(?:for|until)\s+(.+)$/i.exec(raw))) {
    const read = readTarget(m[1] as string, /to|is|appears?|disappears?|goes|go|shows?|be/)
    if (!read.ok) return fail(read.message === "missing target" ? 'say what to wait for, e.g. Wait for "Results" to appear.' : read.message)
    const tail = read.value.rest
    if (tail === "" || /^(?:to\s+)?(?:appear|appears|show|shows|be\s+visible|is\s+visible)$/i.test(tail)) {
      return ok({ _tag: "WaitFor", target: read.value.target, state: "visible", line })
    }
    if (/^(?:to\s+)?(?:disappear|disappears|go\s+away|goes\s+away|be\s+hidden|is\s+hidden)$/i.test(tail)) {
      return ok({ _tag: "WaitFor", target: read.value.target, state: "hidden", line })
    }
    return fail('say whether to wait for it to appear or disappear, e.g. Wait for "Loading" to disappear.')
  }
  if ((m = /^(accept|allow|reject|decline|refuse)(?:\s+all)?\s+cookies$/i.exec(raw))) {
    return ok({ _tag: "Cookies", choice: /^(accept|allow)$/i.test(m[1] as string) ? "accept" : "reject", line })
  }
  if ((m = /^(?:take\s+(?:a\s+)?)?screenshot(?:\s+(?:called|named)?\s*(.*))?$/i.exec(raw))) {
    const written = (m[1] ?? "").trim()
    if (written === "") return ok({ _tag: "Screenshot", line })
    const name = readWholeValue(written)
    return name.ok ? ok({ _tag: "Screenshot", name: name.value, line }) : name
  }
  if ((m = /^remember\s+(?:the\s+text\s+of\s+)?(.+)$/i.exec(raw))) {
    const read = readTarget(m[1] as string, /as/)
    if (!read.ok) return read
    const as = /^as\s+(.+)$/i.exec(read.value.rest)
    if (as === null) return fail('say what to call the value, e.g. Remember "Order number" as order.')
    const name = (as[1] as string).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return fail('name the value with one word, e.g. Remember "Order number" as order.')
    return ok({ _tag: "Remember", target: read.value.target, name, line })
  }
  return undefined
}

// --- suggestions ------------------------------------------------------------------

const VERBS = [
  "Go to", "Go back", "Go forward", "Reload", "Click", "Double-click", "Right-click", "Hover over", "Type", "Fill",
  "Clear", "Select", "Check", "Uncheck", "Press", "Wait", "Expect", "Accept cookies", "Reject cookies",
  "Take a screenshot", "Remember",
] as const

const distance = (a: string, b: string): number => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0] as number
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const current = row[j] as number
      row[j] = Math.min(current + 1, (row[j - 1] as number) + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1))
      previous = current
    }
  }
  return row[b.length] as number
}

const unknownAction = (raw: string): string => {
  const words = raw.split(/\s+/)
  let best: { readonly verb: string; readonly written: string; readonly score: number } | undefined
  for (const verb of VERBS) {
    const count = verb.split(/\s+/).length
    const written = words.slice(0, count).join(" ")
    const score = distance(written.toLowerCase(), verb.toLowerCase())
    if (score <= 2 && score < verb.length / 2 && (best === undefined || score < best.score)) best = { verb, written, score }
  }
  if (best !== undefined) return `unknown action "${best.written}". Did you mean "${best.verb}"?`
  return `unknown action "${words[0] ?? raw}". Actions start with: ${VERBS.join(", ")}.`
}

// --- variables --------------------------------------------------------------------

const textsOf = (action: Action): ReadonlyArray<string> => {
  const target = "target" in action ? [action.target._tag === "Text" ? action.target.text : action.target.selector] : []
  switch (action._tag) {
    case "GoTo":
      return [action.url]
    case "Type":
    case "ExpectText":
    case "ExpectTargetText":
    case "ExpectTitle":
    case "ExpectUrl":
      return [...target, action.text]
    case "Select":
      return [...target, action.option]
    default:
      return target
  }
}

const checkVariables = (action: Action, remembered: ReadonlySet<string>): string | undefined => {
  for (const text of textsOf(action)) {
    for (const match of text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) {
      const name = match[1] as string
      if (name.startsWith("secret.")) {
        if (!/^secret\.[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return "give the secret a name, e.g. {{secret.SHOP_PASSWORD}}."
        continue
      }
      if (name.startsWith("random.")) {
        if (!(RANDOM_VARIABLES as ReadonlyArray<string>).includes(name.slice("random.".length))) {
          return `{{${name}}} isn't a random value Ferrit makes. Use {{random.email}}, {{random.number}} or {{random.text}}.`
        }
        continue
      }
      if (name === "today" || remembered.has(name)) continue
      return `{{${name}}} isn't defined. Remember a value first, or use {{secret.NAME}}, {{random.email}}, {{random.number}}, {{random.text}} or {{today}}.`
    }
  }
  return undefined
}

const checkUrl = (url: string, hasBase: boolean): string | undefined => {
  if (url.startsWith("/")) {
    return hasBase ? undefined : `"${url}" is a path; the first Go to needs a full URL such as https://example.com.`
  }
  if (/^\{\{/.test(url)) return undefined
  try {
    const parsed = new URL(url)
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return undefined
  } catch {
    // fall through
  }
  return `"${url}" isn't a web address. Use one starting with https:// or http://.`
}

// --- the parser -------------------------------------------------------------------

export const parseAutoTestScript = (source: string): ParseResult => {
  const issues: Array<ScriptIssue> = []
  const steps: Array<Step> = []
  const remembered = new Set<string>()
  let current: { title?: string; line: number; actions: Array<Action> } = { line: 0, actions: [] }
  let actionLines = 0
  let hasBase = false

  const closeStep = () => {
    if (current.actions.length > 0) steps.push(current)
    else if (current.title !== undefined) {
      issues.push({ line: current.line, severity: "warning", message: `Step "${current.title}" has no actions.` })
    }
  }

  source.split(/\r?\n/).forEach((text, index) => {
    const line = index + 1
    let raw = normalizeQuotes(text).trim()
    if (raw === "" || raw.startsWith("//")) return
    if (raw.startsWith("#")) {
      closeStep()
      current = { title: raw.replace(/^#+/, "").trim(), line, actions: [] }
      return
    }
    raw = raw.replace(/\.$/, "").trim()
    actionLines++

    const parsed = parseAction(raw, line) ?? fail(unknownAction(raw))
    const problem = parsed.ok
      ? (parsed.value._tag === "GoTo" ? checkUrl(parsed.value.url, hasBase) : undefined) ?? checkVariables(parsed.value, remembered)
      : parsed.message
    if (problem !== undefined || !parsed.ok) {
      issues.push({ line, severity: "error", message: `Line ${line}: ${problem}` })
      return
    }
    const action = parsed.value
    if (actionLines === 1 && action._tag !== "GoTo") {
      issues.push({ line, severity: "error", message: 'Start the auto test with a "Go to" line so it knows which page to open.' })
    }
    if (action._tag === "GoTo" && !action.url.startsWith("/")) hasBase = true
    if (action._tag === "Remember") remembered.add(action.name)
    if (current.actions.length === 0 && current.title === undefined) current.line = line
    current.actions.push(action)
  })
  closeStep()

  if (actionLines === 0) {
    return { script: { steps: [] }, issues: [{ line: 1, severity: "error", message: "Write at least one action, starting with a Go to line." }] }
  }
  const script: AutoTestScript = { steps }
  return { script, issues: [...issues].sort((a, b) => a.line - b.line) }
}

/**
 * One action line, checked against what earlier lines set up: values they
 * remembered, and whether a full-URL Go to has run (so paths like /basket
 * work). For the authoring agent's `run_line`, which runs a script one line
 * at a time (docs/auto-tests.md §6.2). Headings and blank lines aren't actions.
 */
export const parseScriptLine = (
  text: string,
  context: { readonly line: number; readonly remembered: ReadonlySet<string>; readonly hasBase: boolean },
): { readonly ok: true; readonly action: Action } | { readonly ok: false; readonly message: string } => {
  const raw = normalizeQuotes(text).trim().replace(/\.$/, "").trim()
  if (raw === "" || raw.startsWith("#") || raw.startsWith("//")) {
    return { ok: false, message: "That's a heading, comment or blank line, not an action. Send one action, e.g. Click \"Sign in\"." }
  }
  if (raw.includes("\n")) return { ok: false, message: "Send one line at a time." }
  const parsed = parseAction(raw, context.line) ?? fail(unknownAction(raw))
  if (!parsed.ok) return { ok: false, message: parsed.message }
  const action = parsed.value
  if (!context.hasBase && action._tag !== "GoTo") return { ok: false, message: 'Start with a "Go to" line so the browser knows which page to open.' }
  const problem = (action._tag === "GoTo" ? checkUrl(action.url, context.hasBase) : undefined) ?? checkVariables(action, context.remembered)
  return problem === undefined ? { ok: true, action } : { ok: false, message: problem }
}

// --- describe-back ----------------------------------------------------------------

const quote = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`

const ordinalWord = (nth: Nth): string => {
  if (nth === "last") return "last"
  const words = ["first", "second", "third", "fourth", "fifth"]
  const word = words[nth]
  if (word !== undefined) return word
  const n = nth + 1
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")
  return `${n}${suffix}`
}

/** A target as a script would write it, e.g. `the second link "Read more"`. */
export const describeTarget = (target: Target): string => {
  const kind = target._tag === "Css" ? "css" : target._tag === "XPath" ? "xpath" : target.kind === "any" ? "" : target.kind
  const value = quote(target._tag === "Text" ? target.text : target.selector)
  const prefix = [target.nth === undefined ? "" : ordinalWord(target.nth), kind].filter((part) => part !== "").join(" ")
  const using = target._tag === "Text" && target.using !== undefined
    ? ` using ${target.using._tag === "Css" ? "css" : "xpath"} ${quote(target.using.selector)}`
    : ""
  if (prefix === "") return value + using
  return (target.nth === undefined && (kind === "css" || kind === "xpath") ? `${kind} ${value}` : `the ${prefix} ${value}`) + using
}

/** An action as one canonical script line; parsing it gives the same action back. */
export const describeAction = (action: Action): string => {
  switch (action._tag) {
    case "GoTo":
      return `Go to ${action.url}`
    case "GoBack":
      return "Go back"
    case "GoForward":
      return "Go forward"
    case "Reload":
      return "Reload"
    case "Click":
      return `${action.clicks === 2 ? "Double-click" : action.button === "right" ? "Right-click" : "Click"} ${describeTarget(action.target)}`
    case "Hover":
      return `Hover over ${describeTarget(action.target)}`
    case "Type":
      return `Type ${quote(action.text)} into ${describeTarget(action.target)}`
    case "Clear":
      return `Clear ${describeTarget(action.target)}`
    case "Select":
      return `Select ${quote(action.option)} from ${describeTarget(action.target)}`
    case "SetChecked":
      return `${action.checked ? "Check" : "Uncheck"} ${describeTarget(action.target)}`
    case "Press":
      return `Press ${action.key === " " ? "Space" : action.key}`
    case "WaitSeconds":
      return `Wait ${action.seconds} ${action.seconds === 1 ? "second" : "seconds"}`
    case "WaitFor":
      return `Wait for ${describeTarget(action.target)} to ${action.state === "visible" ? "appear" : "disappear"}`
    case "ExpectText":
      return `Expect ${action.present ? "" : "not "}to see ${quote(action.text)}`
    case "ExpectState":
      return `Expect ${describeTarget(action.target)} to be ${action.state}`
    case "ExpectTargetText":
      return `Expect ${describeTarget(action.target)} to ${action.mode === "contain" ? "contain" : "have text"} ${quote(action.text)}`
    case "ExpectTitle":
      return `Expect the title to ${action.mode} ${quote(action.text)}`
    case "ExpectUrl":
      return action.mode === "match" ? `Expect the URL to match /${action.text}/` : `Expect the URL to ${action.mode} ${quote(action.text)}`
    case "Cookies":
      return action.choice === "accept" ? "Accept cookies" : "Reject cookies"
    case "Screenshot":
      return action.name === undefined ? "Take a screenshot" : `Take a screenshot called ${quote(action.name)}`
    case "Remember":
      return `Remember the text of ${describeTarget(action.target)} as ${action.name}`
  }
}
