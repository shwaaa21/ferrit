// The auto test script language: what a parsed script is.
// Grammar and examples: docs/auto-tests.md §3. Pure data; no browser types here.

/** Which kind of element a text target may match. `any` lets the runner choose by action. */
export type TargetKind = "any" | "button" | "link" | "field" | "checkbox" | "radio" | "heading" | "image" | "text" | "option" | "tab"

/**
 * Which match to use when several elements fit: a 0-based index, or `last`.
 * Absent means the first, and the runner records a warning if there were more.
 */
export type Nth = number | "last"

export type Target =
  | {
    readonly _tag: "Text"
    readonly text: string
    readonly kind: TargetKind
    readonly nth?: Nth
    /**
     * `Click "Add to basket" using css "…"`: match by the selector, but report
     * and explain failures by the readable name.
     */
    readonly using?: { readonly _tag: "Css" | "XPath"; readonly selector: string }
  }
  | { readonly _tag: "Css"; readonly selector: string; readonly nth?: Nth }
  | { readonly _tag: "XPath"; readonly selector: string; readonly nth?: Nth }

export type ElementState = "visible" | "hidden" | "enabled" | "disabled" | "checked" | "unchecked"
export type TextMode = "be" | "contain"
export type UrlMode = "be" | "contain" | "match"

/** Every action keeps the line it came from, for results and error messages. */
interface At {
  readonly line: number
}

export type Action =
  | At & { readonly _tag: "GoTo"; readonly url: string }
  | At & { readonly _tag: "GoBack" }
  | At & { readonly _tag: "GoForward" }
  | At & { readonly _tag: "Reload" }
  | At & { readonly _tag: "Click"; readonly target: Target; readonly clicks: 1 | 2; readonly button: "left" | "right" }
  | At & { readonly _tag: "Hover"; readonly target: Target }
  | At & { readonly _tag: "Type"; readonly text: string; readonly target: Target }
  | At & { readonly _tag: "Clear"; readonly target: Target }
  | At & { readonly _tag: "Select"; readonly option: string; readonly target: Target }
  | At & { readonly _tag: "SetChecked"; readonly target: Target; readonly checked: boolean }
  | At & { readonly _tag: "Press"; readonly key: string }
  | At & { readonly _tag: "WaitSeconds"; readonly seconds: number }
  | At & { readonly _tag: "WaitFor"; readonly target: Target; readonly state: "visible" | "hidden" }
  | At & { readonly _tag: "ExpectText"; readonly text: string; readonly present: boolean }
  | At & { readonly _tag: "ExpectState"; readonly target: Target; readonly state: ElementState }
  | At & { readonly _tag: "ExpectTargetText"; readonly target: Target; readonly mode: TextMode; readonly text: string }
  | At & { readonly _tag: "ExpectTitle"; readonly mode: TextMode; readonly text: string }
  | At & { readonly _tag: "ExpectUrl"; readonly mode: UrlMode; readonly text: string }
  | At & { readonly _tag: "Cookies"; readonly choice: "accept" | "reject" }
  | At & { readonly _tag: "Screenshot"; readonly name?: string }
  | At & { readonly _tag: "Remember"; readonly target: Target; readonly name: string }

export type ActionTag = Action["_tag"]

export interface Step {
  /** The `# heading` that started the step; absent for actions before the first heading. */
  readonly title?: string
  readonly line: number
  readonly actions: ReadonlyArray<Action>
}

export interface AutoTestScript {
  readonly steps: ReadonlyArray<Step>
}

export interface ScriptIssue {
  readonly line: number
  readonly severity: "error" | "warning"
  readonly message: string
}

export interface ParseResult {
  readonly script: AutoTestScript
  /** Every problem found, in line order. The script can run only when none is an error. */
  readonly issues: ReadonlyArray<ScriptIssue>
}

export const hasErrors = (result: ParseResult): boolean => result.issues.some((issue) => issue.severity === "error")

/** Longest a `Wait n seconds` may be; longer waits belong in `Wait for … to appear`. */
export const MAX_WAIT_SECONDS = 10

/** Values `{{random.*}}` can produce. */
export const RANDOM_VARIABLES = ["email", "number", "text"] as const
