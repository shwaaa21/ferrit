import type { Action } from "./AutoTestScript.ts"
import { describeAction, parseAutoTestScript } from "./parseAutoTestScript.ts"

// A fix can't hide an outage (docs/auto-tests.md §6.4a): an AI edit may change
// how an auto test finds and drives the site (targets, waits, step order, extra
// steps), never what it checks. Every expectation must survive with the same
// claim: the same text, title or URL, the same mode (`be` stays `be`), the same
// state. Only an expectation's target may change, since a renamed button is
// exactly the drift a fix is for.

/** What an expectation claims, without how it finds its element. Undefined for actions that aren't expectations. */
const claimOf = (action: Action): string | undefined => {
  switch (action._tag) {
    case "ExpectText":
      return `${action.present ? "see" : "not see"} ${JSON.stringify(action.text)}`
    case "ExpectTitle":
      return `the title to ${action.mode} ${JSON.stringify(action.text)}`
    case "ExpectUrl":
      return `the URL to ${action.mode} ${JSON.stringify(action.text)}`
    case "ExpectState":
      return `an element to be ${action.state}`
    case "ExpectTargetText":
      return `an element to ${action.mode} ${JSON.stringify(action.text)}`
    default:
      return undefined
  }
}

const expectationsIn = (script: string): ReadonlyArray<{ readonly claim: string; readonly line: string }> =>
  parseAutoTestScript(script).script.steps.flatMap((step) =>
    step.actions.flatMap((action) => {
      const claim = claimOf(action)
      return claim === undefined ? [] : [{ claim, line: describeAction(action) }]
    })
  )

/**
 * The expectations in `before` that `after` removed or weakened, as script
 * lines; empty when every one is kept. Counts repeats: two `Expect to see "X"`
 * lines need two in the edit.
 */
export const droppedExpectations = (before: string, after: string): ReadonlyArray<string> => {
  const remaining = new Map<string, number>()
  for (const { claim } of expectationsIn(after)) remaining.set(claim, (remaining.get(claim) ?? 0) + 1)
  const dropped: Array<string> = []
  for (const { claim, line } of expectationsIn(before)) {
    const left = remaining.get(claim) ?? 0
    if (left > 0) remaining.set(claim, left - 1)
    else dropped.push(line)
  }
  return dropped
}

/** The message an AI gets when its edit drops expectations; undefined when it keeps them all. */
export const keepExpectationsMessage = (before: string, after: string): string | undefined => {
  const dropped = droppedExpectations(before, after)
  if (dropped.length === 0) return undefined
  return `A fix may change how the auto test finds and drives the site, never what it checks. Put back, unchanged: ${dropped.join("; ")}. If the expected outcome no longer happens, the site is broken: report that instead.`
}
