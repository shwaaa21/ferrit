import { describe, expect, it } from "vitest"
import type { Action, ParseResult } from "./AutoTestScript.ts"
import { hasErrors } from "./AutoTestScript.ts"
import { describeAction, parseAutoTestScript, parseScriptLine } from "./parseAutoTestScript.ts"

const START = "Go to https://shop.example.com\n"

/** Parses `START` + one line and returns that line's action, failing on any issue. */
const one = (line: string): Action => {
  const result = parseAutoTestScript(START + line)
  expect(result.issues).toEqual([])
  const action = result.script.steps[0]?.actions[1]
  if (action === undefined) throw new Error(`no action parsed from: ${line}`)
  return action
}

/** The issues for `START` + the given lines. */
const issuesOf = (lines: string): ParseResult["issues"] => parseAutoTestScript(START + lines).issues

const text = (value: string, extra: object = {}) => ({ _tag: "Text", text: value, kind: "any", ...extra })

describe("parseAutoTestScript: structure", () => {
  it("groups actions into steps by # headings, ignoring comments and blank lines", () => {
    const result = parseAutoTestScript(`Go to https://shop.example.com
// a comment

# Search
Type "shoes" into "Search"
Press Enter

# Basket
Click "Add to basket"`)
    expect(result.issues).toEqual([])
    expect(result.script.steps.map((s) => [s.title, s.line, s.actions.map((a) => a._tag)])).toEqual([
      [undefined, 1, ["GoTo"]],
      ["Search", 4, ["Type", "Press"]],
      ["Basket", 8, ["Click"]],
    ])
  })

  it("keeps each action's line number", () => {
    const result = parseAutoTestScript(`${START}\n\nClick "Go"`)
    expect(result.script.steps[0]?.actions.map((a) => a.line)).toEqual([1, 4])
  })

  it("rejects an empty script", () => {
    expect(parseAutoTestScript("  \n// only a comment\n").issues).toEqual([
      { line: 1, severity: "error", message: "Write at least one action, starting with a Go to line." },
    ])
  })

  it("requires the auto test to start with Go to", () => {
    expect(parseAutoTestScript('Click "Sign in"').issues).toContainEqual({
      line: 1,
      severity: "error",
      message: 'Start the auto test with a "Go to" line so it knows which page to open.',
    })
  })

  it("drops empty steps with a warning", () => {
    expect(parseAutoTestScript(`${START}# Nothing here\n# Next\nReload`).issues).toEqual([
      { line: 2, severity: "warning", message: 'Step "Nothing here" has no actions.' },
    ])
  })
})

describe("parseAutoTestScript: navigation", () => {
  it("reads Go to and its synonyms", () => {
    for (const verb of ["Go to", "go to", "Open", "Visit", "Navigate to"]) {
      expect(parseAutoTestScript(`${verb} https://shop.example.com/a`).script.steps[0]?.actions[0])
        .toEqual({ _tag: "GoTo", url: "https://shop.example.com/a", line: 1 })
    }
  })

  it("accepts a quoted URL and a trailing full stop", () => {
    expect(parseAutoTestScript('Go to "https://shop.example.com".').script.steps[0]?.actions[0])
      .toEqual({ _tag: "GoTo", url: "https://shop.example.com", line: 1 })
  })

  it("allows paths after the first full URL", () => {
    expect(one("Go to /basket")).toEqual({ _tag: "GoTo", url: "/basket", line: 2 })
  })

  it("rejects a path before any full URL, and non-http URLs", () => {
    expect(parseAutoTestScript("Go to /basket").issues[0]?.message)
      .toBe('Line 1: "/basket" is a path; the first Go to needs a full URL such as https://example.com.')
    expect(issuesOf("Go to ftp://files.example.com")[0]?.message)
      .toBe('Line 2: "ftp://files.example.com" isn\'t a web address. Use one starting with https:// or http://.')
  })

  it("reads back, forward and reload", () => {
    expect(one("Go back")._tag).toBe("GoBack")
    expect(one("Go forward")._tag).toBe("GoForward")
    expect(one("Reload")._tag).toBe("Reload")
    expect(one("Refresh the page")._tag).toBe("Reload")
  })
})

describe("parseAutoTestScript: targets", () => {
  it("reads a quoted target by what a person sees", () => {
    expect(one('Click "Sign in"')).toEqual({ _tag: "Click", target: text("Sign in"), clicks: 1, button: "left", line: 2 })
  })

  it("accepts an unquoted target when the line is unambiguous", () => {
    expect(one("Click Sign in")).toMatchObject({ target: text("Sign in") })
  })

  it("accepts smart quotes and single quotes", () => {
    expect(one("Click “Sign in”")).toMatchObject({ target: text("Sign in") })
    expect(one("Click 'Don\\'t ask again'")).toMatchObject({ target: text("Don't ask again") })
  })

  it("reads the kind of element, before or after the text", () => {
    expect(one('Click the link "Basket"')).toMatchObject({ target: text("Basket", { kind: "link" }) })
    expect(one('Click the "Basket" link')).toMatchObject({ target: text("Basket", { kind: "link" }) })
    expect(one('Click the button "Pay"')).toMatchObject({ target: text("Pay", { kind: "button" }) })
    expect(one('Check the check box "Remember me"')).toMatchObject({ target: text("Remember me", { kind: "checkbox" }) })
  })

  it("reads which match to use", () => {
    expect(one('Click the second link "Read more"')).toMatchObject({ target: text("Read more", { kind: "link", nth: 1 }) })
    expect(one('Click the 3rd "Add"')).toMatchObject({ target: text("Add", { nth: 2 }) })
    expect(one('Click the last button "Remove"')).toMatchObject({ target: text("Remove", { kind: "button", nth: "last" }) })
    expect(one('Click the first "Add"')).toMatchObject({ target: text("Add", { nth: 0 }) })
  })

  it("reads css and xpath selectors", () => {
    expect(one('Click css ".product-card .add"')).toMatchObject({ target: { _tag: "Css", selector: ".product-card .add" } })
    expect(one("Click xpath \"//nav/a[2]\"")).toMatchObject({ target: { _tag: "XPath", selector: "//nav/a[2]" } })
    expect(one('Click the second css ".add"')).toMatchObject({ target: { _tag: "Css", selector: ".add", nth: 1 } })
  })

  it("reads a readable name pinned to a selector with using", () => {
    expect(one('Click "Add to basket" using css "button[data-test=add]"')).toMatchObject({
      target: text("Add to basket", { using: { _tag: "Css", selector: "button[data-test=add]" } }),
    })
    expect(one("Click the second button \"Add\" using xpath \"//form//button\"")).toMatchObject({
      target: text("Add", { kind: "button", nth: 1, using: { _tag: "XPath", selector: "//form//button" } }),
    })
    expect(one('Click Add to basket using css ".add"')).toMatchObject({
      target: text("Add to basket", { using: { _tag: "Css", selector: ".add" } }),
    })
  })

  it("keeps using working inside longer lines", () => {
    expect(one('Type "shoes" into "Search" using css "#q"')).toMatchObject({
      text: "shoes",
      target: text("Search", { using: { _tag: "Css", selector: "#q" } }),
    })
    expect(one('Expect "Basket" using css ".basket-count" to contain "1"')).toMatchObject({
      _tag: "ExpectTargetText",
      target: text("Basket", { using: { _tag: "Css", selector: ".basket-count" } }),
      text: "1",
    })
    expect(one('Select "UK 9" from "Size" using css "select#size"')).toMatchObject({
      option: "UK 9",
      target: text("Size", { using: { _tag: "Css", selector: "select#size" } }),
    })
  })

  it("treats using as plain text unless a selector follows", () => {
    expect(one("Click Sign in using Google")).toMatchObject({ target: text("Sign in using Google") })
  })

  it("rejects using without a selector, and on a selector target", () => {
    expect(issuesOf('Click "Add" using css ""')[0]?.message).toBe("Line 2: the css selector after using is empty.")
    expect(issuesOf('Click "Add" using "#add"')[0]?.message)
      .toBe('Line 2: say which kind of selector follows using, e.g. using css "#add" or using xpath "//button".')
    expect(issuesOf('Click css ".a" using css ".b"')[0]?.message)
      .toBe("Line 2: using pins a readable name to a selector; this target is already a selector.")
  })

  it("rejects a missing target and an empty selector", () => {
    expect(issuesOf("Click")[0]?.message).toBe('Line 2: say what to click, e.g. Click "Sign in".')
    expect(issuesOf('Click css ""')[0]?.message).toBe("Line 2: the css selector is empty.")
  })
})

describe("parseAutoTestScript: interaction", () => {
  it("reads click variants", () => {
    expect(one('Tap "Menu"')).toMatchObject({ _tag: "Click", clicks: 1, button: "left" })
    expect(one('Double-click "Item"')).toMatchObject({ _tag: "Click", clicks: 2, button: "left" })
    expect(one('Double click "Item"')).toMatchObject({ _tag: "Click", clicks: 2 })
    expect(one('Right-click "Item"')).toMatchObject({ _tag: "Click", clicks: 1, button: "right" })
  })

  it("reads hover", () => {
    expect(one('Hover over "Account"')).toEqual({ _tag: "Hover", target: text("Account"), line: 2 })
    expect(one('Hover "Account"')._tag).toBe("Hover")
  })

  it("reads typing in its three phrasings", () => {
    const expected = { _tag: "Type", text: "running shoes", target: text("Search"), line: 2 }
    expect(one('Type "running shoes" into "Search"')).toEqual(expected)
    expect(one('Enter "running shoes" in "Search"')).toEqual(expected)
    expect(one('Fill "Search" with "running shoes"')).toEqual(expected)
    expect(one("Type running shoes into Search")).toEqual(expected)
  })

  it("keeps quoted text exactly, including words like into", () => {
    expect(one('Type "walk into town" into "Search"')).toMatchObject({ text: "walk into town", target: text("Search") })
  })

  it("rejects typing without a field", () => {
    expect(issuesOf('Type "hello"')[0]?.message)
      .toBe('Line 2: say which field to type into, e.g. Type "hello" into "Search".')
  })

  it("reads clear, select and check boxes", () => {
    expect(one('Clear "Search"')).toEqual({ _tag: "Clear", target: text("Search"), line: 2 })
    expect(one('Select "UK 9" from "Size"')).toEqual({ _tag: "Select", option: "UK 9", target: text("Size"), line: 2 })
    expect(one('Choose "UK 9" from the field "Size"')).toMatchObject({ option: "UK 9", target: text("Size", { kind: "field" }) })
    expect(one('Check "Remember me"')).toEqual({ _tag: "SetChecked", target: text("Remember me"), checked: true, line: 2 })
    expect(one('Tick "Terms"')).toMatchObject({ _tag: "SetChecked", checked: true })
    expect(one('Uncheck "Newsletter"')).toMatchObject({ _tag: "SetChecked", checked: false })
    expect(one('Untick "Newsletter"')).toMatchObject({ _tag: "SetChecked", checked: false })
  })

  it("reads keys, normalising their names", () => {
    expect(one("Press Enter")).toEqual({ _tag: "Press", key: "Enter", line: 2 })
    expect(one("press enter")).toMatchObject({ key: "Enter" })
    expect(one("Press the Escape key")).toMatchObject({ key: "Escape" })
    expect(one("Press control+a")).toMatchObject({ key: "Control+a" })
    expect(one("Press Arrow Down")).toMatchObject({ key: "ArrowDown" })
    expect(issuesOf("Press Banana")[0]?.message).toContain('Line 2: "Banana" isn\'t a key Ferrit knows.')
  })
})

describe("parseAutoTestScript: waiting", () => {
  it("reads fixed waits up to the limit", () => {
    expect(one("Wait 2 seconds")).toEqual({ _tag: "WaitSeconds", seconds: 2, line: 2 })
    expect(one("Wait 1 second")).toMatchObject({ seconds: 1 })
    expect(one("Wait 0.5 seconds")).toMatchObject({ seconds: 0.5 })
    expect(issuesOf("Wait 30 seconds")[0]?.message)
      .toBe('Line 2: waits are capped at 10 seconds. To wait for something, use Wait for "Results" to appear.')
    expect(issuesOf("Wait 0 seconds")[0]?.message).toBe("Line 2: wait for more than 0 seconds.")
  })

  it("reads waits for an element", () => {
    expect(one('Wait for "Results" to appear')).toEqual({ _tag: "WaitFor", target: text("Results"), state: "visible", line: 2 })
    expect(one('Wait until "Loading" disappears')).toMatchObject({ state: "hidden", target: text("Loading") })
    expect(one('Wait for "Results"')).toMatchObject({ state: "visible" })
  })
})

describe("parseAutoTestScript: expectations", () => {
  it("reads text on the page, with every expectation verb", () => {
    for (const verb of ["Expect", "Verify", "Make sure", "Check that", "Assert", "Ensure"]) {
      expect(one(`${verb} to see "Welcome back"`)).toEqual({ _tag: "ExpectText", text: "Welcome back", present: true, line: 2 })
    }
    expect(one('Expect not to see "Something went wrong"')).toMatchObject({ present: false })
    expect(one('Make sure you see "Welcome"')).toMatchObject({ _tag: "ExpectText", present: true })
    expect(one('Make sure the page shows "Welcome"')).toMatchObject({ _tag: "ExpectText", present: true })
  })

  it("reads an element's state", () => {
    expect(one('Expect the button "Pay now" to be enabled'))
      .toEqual({ _tag: "ExpectState", target: text("Pay now", { kind: "button" }), state: "enabled", line: 2 })
    expect(one('Verify "Error" is hidden')).toMatchObject({ state: "hidden" })
    expect(one('Expect "Terms" to be checked')).toMatchObject({ state: "checked" })
  })

  it("reads an element's text", () => {
    expect(one('Expect "Basket" to contain "1"'))
      .toEqual({ _tag: "ExpectTargetText", target: text("Basket"), mode: "contain", text: "1", line: 2 })
    expect(one('Make sure "Total" is "£42.00"')).toMatchObject({ mode: "be", text: "£42.00" })
    expect(one('Expect "Total" to have text "£42.00"')).toMatchObject({ mode: "be" })
  })

  it("reads title and URL checks", () => {
    expect(one('Expect the title to contain "Checkout"')).toEqual({ _tag: "ExpectTitle", mode: "contain", text: "Checkout", line: 2 })
    expect(one('Expect the page title to be "Basket"')).toMatchObject({ _tag: "ExpectTitle", mode: "be" })
    expect(one('Expect the URL to contain "/checkout"')).toEqual({ _tag: "ExpectUrl", mode: "contain", text: "/checkout", line: 2 })
    expect(one("Expect the url to match /order\\/\\d+/")).toMatchObject({ _tag: "ExpectUrl", mode: "match", text: "order\\/\\d+" })
    expect(issuesOf("Expect the URL to match /([/")[0]?.message).toContain('Line 2: "/([/" isn\'t a valid pattern')
  })

  it("explains an expectation it can't read", () => {
    expect(issuesOf('Expect "Basket" to sparkle')[0]?.message).toBe(
      'Line 2: couldn\'t read this expectation. Try Expect to see "text", Expect "Basket" to contain "1", or Expect the URL to contain "/path".',
    )
  })
})

describe("parseAutoTestScript: other actions", () => {
  it("reads cookie choices", () => {
    expect(one("Accept cookies")).toEqual({ _tag: "Cookies", choice: "accept", line: 2 })
    expect(one("Accept all cookies")).toMatchObject({ choice: "accept" })
    expect(one("Reject cookies")).toMatchObject({ choice: "reject" })
    expect(one("Decline cookies")).toMatchObject({ choice: "reject" })
  })

  it("reads screenshots, named or not", () => {
    expect(one("Take a screenshot")).toEqual({ _tag: "Screenshot", line: 2 })
    expect(one('Take a screenshot called "basket"')).toEqual({ _tag: "Screenshot", name: "basket", line: 2 })
    expect(one('Screenshot "basket"')).toMatchObject({ name: "basket" })
  })

  it("reads remember", () => {
    expect(one('Remember the text of "Order number" as order'))
      .toEqual({ _tag: "Remember", target: text("Order number"), name: "order", line: 2 })
    expect(one('Remember "Order number" as orderId')).toMatchObject({ name: "orderId" })
    expect(issuesOf('Remember "Order number" as my order')[0]?.message)
      .toBe('Line 2: name the value with one word, e.g. Remember "Order number" as order.')
  })
})

describe("parseAutoTestScript: variables", () => {
  it("accepts secrets, random values, today and remembered values", () => {
    const result = parseAutoTestScript(`${START}Type "{{secret.SHOP_EMAIL}}" into "Email"
Type "{{random.email}}" into "Other"
Type "{{today}}" into "Date"
Remember "Order number" as order
Expect to see "{{order}}"`)
    expect(result.issues).toEqual([])
  })

  it("rejects unknown variables, and values used before they're remembered", () => {
    expect(issuesOf('Type "{{nope}}" into "Email"')[0]?.message)
      .toBe('Line 2: {{nope}} isn\'t defined. Remember a value first, or use {{secret.NAME}}, {{random.email}}, {{random.number}}, {{random.text}} or {{today}}.')
    expect(issuesOf('Expect to see "{{order}}"\nRemember "Order" as order')[0]?.message).toContain("{{order}} isn't defined")
    expect(issuesOf('Type "{{random.colour}}" into "Email"')[0]?.message)
      .toBe("Line 2: {{random.colour}} isn't a random value Ferrit makes. Use {{random.email}}, {{random.number}} or {{random.text}}.")
    expect(issuesOf('Type "{{secret.}}" into "Email"')[0]?.message).toBe("Line 2: give the secret a name, e.g. {{secret.SHOP_PASSWORD}}.")
  })
})

describe("parseAutoTestScript: unknown lines", () => {
  it("suggests the closest action", () => {
    expect(issuesOf('Clik "Sign in"')).toEqual([
      { line: 2, severity: "error", message: 'Line 2: unknown action "Clik". Did you mean "Click"?' },
    ])
    expect(issuesOf("Go too /basket")[0]?.message).toBe('Line 2: unknown action "Go too". Did you mean "Go to"?')
  })

  it("lists the actions when nothing is close", () => {
    expect(issuesOf("Dance wildly")[0]?.message).toMatch(/^Line 2: unknown action "Dance"\. Actions start with: Go to, Go back/)
  })

  it("reports every problem at once, in line order", () => {
    const result = parseAutoTestScript(`${START}Clik "A"\nWait 99 seconds\nPress Banana`)
    expect(hasErrors(result)).toBe(true)
    expect(result.issues.map((i) => i.line)).toEqual([2, 3, 4])
  })
})

describe("describeAction", () => {
  it("writes each action back in canonical form, which parses to the same action", () => {
    const script = `${START}Go to /basket
Go back
Go forward
Reload
Click the second link "Read more"
Double-click "Item"
Right-click css ".menu"
Hover over "Account"
Type "running shoes" into the field "Search"
Clear "Search"
Select "UK 9" from "Size"
Check "Remember me"
Uncheck "Newsletter"
Press Control+a
Wait 2 seconds
Wait for "Loading" to disappear
Expect to see "Welcome"
Expect not to see "Error"
Expect the button "Pay" to be enabled
Expect "Basket" to contain "1"
Expect the title to be "Basket"
Expect the URL to match /order\\/\\d+/
Accept cookies
Take a screenshot called "basket"
Remember the text of "Order number" as order
Expect the last xpath "//li" to contain "{{order}}"
Click the button "Add to basket" using css "button[data-test=add]"
Type "shoes" into "Search" using xpath "//input[@name='q']"`
    const first = parseAutoTestScript(script)
    expect(first.issues).toEqual([])
    const actions = first.script.steps.flatMap((s) => s.actions)
    const rewritten = actions.map(describeAction).join("\n")
    const second = parseAutoTestScript(rewritten)
    expect(second.issues).toEqual([])
    const strip = (as: ReadonlyArray<Action>) => as.map(({ line: _line, ...rest }) => rest)
    expect(strip(second.script.steps.flatMap((s) => s.actions))).toEqual(strip(actions))
    expect(describeAction(actions[5]!)).toBe('Click the second link "Read more"')
  })
})

describe("parseScriptLine (one line at a time, for the authoring agent)", () => {
  const fresh = { line: 1, remembered: new Set<string>(), hasBase: false }
  const started = { line: 4, remembered: new Set(["order"]), hasBase: true }

  it("parses one action line with the line number it's given", () => {
    const result = parseScriptLine('Click the button "Add to basket"', started)
    expect(result.ok && result.action).toMatchObject({ _tag: "Click", line: 4, target: { _tag: "Text", text: "Add to basket", kind: "button" } })
  })

  it("needs a Go to with a full URL before anything else", () => {
    expect(parseScriptLine('Click "Sign in"', fresh)).toEqual({ ok: false, message: expect.stringContaining('"Go to"') })
    expect(parseScriptLine("Go to /basket", fresh)).toEqual({ ok: false, message: expect.stringContaining("full URL") })
    expect(parseScriptLine("Go to https://shop.example.com", fresh).ok).toBe(true)
    expect(parseScriptLine("Go to /basket", started).ok).toBe(true)
  })

  it("allows values remembered by earlier lines, and explains unknown ones", () => {
    expect(parseScriptLine('Expect to see "{{order}}"', started).ok).toBe(true)
    expect(parseScriptLine('Expect to see "{{total}}"', started)).toEqual({ ok: false, message: expect.stringContaining("{{total}} isn't defined") })
  })

  it("rejects headings, blank lines and several lines at once", () => {
    expect(parseScriptLine("# Checkout", started).ok).toBe(false)
    expect(parseScriptLine("  ", started).ok).toBe(false)
    expect(parseScriptLine('Click "A"\nClick "B"', started)).toEqual({ ok: false, message: "Send one line at a time." })
  })

  it("explains a line it doesn't understand, as the editor would", () => {
    const result = parseScriptLine('Clik "Sign in"', started)
    expect(result.ok).toBe(false)
  })
})
