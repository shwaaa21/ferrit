import { DateTime } from "effect"

export type AlertAction = "down" | "recovery" | "throttled" | "none"

export interface AlertEvaluationInput {
  readonly paused: boolean
  readonly previousSuccess: boolean | undefined
  readonly currentSuccess: boolean
  readonly lastDownSentAt: DateTime.Utc | undefined
  readonly now: DateTime.Utc
}

/** At most one "down" email per monitor per cooldown window while down. */
export const DOWN_COOLDOWN_MS = 30 * 60 * 1000

const withinCooldown = (last: DateTime.Utc, now: DateTime.Utc): boolean =>
  DateTime.toDateUtc(now).getTime() - DateTime.toDateUtc(last).getTime() < DOWN_COOLDOWN_MS

export const evaluateAlert = (input: AlertEvaluationInput): AlertAction => {
  if (input.paused) {
    return "none"
  }
  if (input.currentSuccess) {
    return input.previousSuccess === false ? "recovery" : "none"
  }
  if (input.previousSuccess === false) {
    if (input.lastDownSentAt !== undefined && withinCooldown(input.lastDownSentAt, input.now)) {
      return "throttled"
    }
    return "down"
  }
  return "none"
}