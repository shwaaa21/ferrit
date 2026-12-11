import { DateTime, Schema } from "effect"
import { parseAutoTestScript } from "../autotest/parseAutoTestScript.ts"

// A guest auto test run (the /demo playground): a real browser run made
// before anyone signed up, kept server-side and handed over once with a
// single-use claim token. Nothing in here knows about teams or users; the
// application layer decides who may claim it.

/** How long a guest run can be claimed for. */
export const GUEST_RUN_TTL_MINUTES = 30

/** One action's result, in the script's own words. */
export const GuestRunAction = Schema.Struct({
  line: Schema.Number,
  description: Schema.String,
  status: Schema.Literals(["passed", "failed", "skipped"]),
  error: Schema.optionalKey(Schema.String),
})
export type GuestRunAction = typeof GuestRunAction.Type

export const GuestRunStep = Schema.Struct({
  line: Schema.Number,
  title: Schema.optionalKey(Schema.String),
  status: Schema.Literals(["passed", "failed", "skipped"]),
  actions: Schema.Array(GuestRunAction),
})
export type GuestRunStep = typeof GuestRunStep.Type

/** The part of a run worth keeping and showing: the verdict and the steps. */
export const GuestRunResult = Schema.Struct({
  status: Schema.Literals(["passed", "failed"]),
  durationMs: Schema.Number,
  summary: Schema.String,
  browser: Schema.optionalKey(Schema.String),
  failedLine: Schema.optionalKey(Schema.Number),
  finalUrl: Schema.optionalKey(Schema.String),
  steps: Schema.Array(GuestRunStep),
})
export type GuestRunResult = typeof GuestRunResult.Type

export class GuestRun extends Schema.Class<GuestRun>("GuestRun")({
  id: Schema.String,
  /** The `ferrit_demo` visitor cookie the run belongs to. */
  visitorId: Schema.String,
  /** The single-use token handed to the browser; it is not the row id. */
  claimToken: Schema.String,
  name: Schema.String,
  script: Schema.String,
  result: GuestRunResult,
  createdAt: Schema.DateTimeUtc,
  expiresAt: Schema.DateTimeUtc,
  claimedAt: Schema.optionalKey(Schema.DateTimeUtc),
  claimedByUserId: Schema.optionalKey(Schema.String),
  monitorId: Schema.optionalKey(Schema.String),
}) {}

export interface NewGuestRunInput {
  readonly id: string
  readonly visitorId: string
  readonly claimToken: string
  readonly script: string
  readonly result: GuestRunResult
  readonly createdAt: DateTime.Utc
  readonly expiresAt: DateTime.Utc
  readonly name?: string | undefined
}

export const newGuestRun = (input: NewGuestRunInput): GuestRun =>
  new GuestRun({
    id: input.id,
    visitorId: input.visitorId,
    claimToken: input.claimToken,
    name: input.name ?? guestRunName(input.script),
    script: input.script,
    result: input.result,
    createdAt: input.createdAt,
    expiresAt: input.expiresAt,
  })

/** Why a run can't be claimed. */
export type ClaimProblem = "expired" | "claimed" | "visitor"

/**
 * Whether this run can be claimed now by this visitor. Claimed first, so a
 * spent token says so even after it would have expired.
 */
export const claimProblem = (
  run: GuestRun,
  options: { readonly now: DateTime.Utc; readonly visitorId: string },
): ClaimProblem | undefined => {
  if (run.claimedAt !== undefined) return "claimed"
  if (DateTime.toDateUtc(options.now).getTime() >= DateTime.toDateUtc(run.expiresAt).getTime()) return "expired"
  if (run.visitorId !== options.visitorId) return "visitor"
  return undefined
}

export const isClaimable = (
  run: GuestRun,
  options: { readonly now: DateTime.Utc; readonly visitorId: string },
): boolean => claimProblem(run, options) === undefined

/** Marks a run claimed by a user. The monitor may be attached afterwards. */
export const markClaimed = (
  run: GuestRun,
  options: { readonly userId: string; readonly now: DateTime.Utc },
): GuestRun =>
  new GuestRun({
    ...run,
    claimedAt: options.now,
    claimedByUserId: options.userId,
  })

/** Puts the created monitor's id on an already-claimed run. */
export const withMonitor = (run: GuestRun, monitorId: string): GuestRun =>
  new GuestRun({ ...run, monitorId })

/** Marks a run claimed and attaches the monitor it became, in one step. */
export const claimRun = (
  run: GuestRun,
  options: { readonly userId: string; readonly monitorId: string; readonly now: DateTime.Utc },
): GuestRun =>
  withMonitor(markClaimed(run, { userId: options.userId, now: options.now }), options.monitorId)

/**
 * A readable name for a run: its first `# heading`, else the host of its
 * first `Go to`, else a generic name.
 */
/** A monitor's name is at most 80 characters (`makeMonitor`), so a run's name is too. */
export const GUEST_RUN_NAME_MAX = 80
const DEFAULT_GUEST_RUN_NAME = "Demo auto test"

const fitName = (name: string): string =>
  name.length <= GUEST_RUN_NAME_MAX ? name : `${name.slice(0, GUEST_RUN_NAME_MAX - 1).trimEnd()}…`

export const guestRunName = (script: string): string => {
  const parsed = parseAutoTestScript(script)
  const title = parsed.script.steps.find((step) => step.title !== undefined)?.title
  if (title !== undefined && title.trim() !== "") return fitName(title.trim())
  const goTo = parsed.script.steps.flatMap((step) => step.actions).find((action) => action._tag === "GoTo")
  if (goTo !== undefined && goTo._tag === "GoTo") {
    let host: string
    try {
      host = new URL(goTo.url).host
    } catch {
      host = goTo.url.trim()
    }
    if (host !== "") return fitName(host)
  }
  return DEFAULT_GUEST_RUN_NAME
}
