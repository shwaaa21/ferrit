import type { DateTime } from "effect"

// Every version of an auto test's script (docs/auto-tests.md §6.4a): a person's
// edit, or an AI fix (approved by someone, or applied automatically). Undo
// restores the version before the latest. Pure data.

export type ScriptAuthor =
  | { readonly kind: "user"; readonly userId: string }
  /** An AI fix: approved by `approvedByUserId`, or applied automatically when absent. */
  | { readonly kind: "ai"; readonly approvedByUserId?: string }

export interface ScriptVersion {
  readonly monitorId: string
  /** 1, 2, 3… in the order they were saved. */
  readonly version: number
  readonly script: string
  readonly createdAt: DateTime.Utc
  readonly author: ScriptAuthor
  readonly note?: string
}

export type TriageVerdict = "fix" | "site_broken" | "unclear"

/** The AI's look at an auto test that started failing: once per incident, before the alert goes out. */
export interface AutoTestTriage {
  readonly id: string
  readonly monitorId: string
  /** The failed check that triggered it. */
  readonly checkId: string
  readonly createdAt: DateTime.Utc
  readonly verdict: TriageVerdict
  /** For the team, in plain English. */
  readonly explanation: string
  /** The script that failed. */
  readonly baseScript: string
  /** The edit that passed a replay, when the verdict is `fix`. */
  readonly proposedScript?: string
  /** `auto`: applied after passing two replays (the auto test opted in). `approved`: someone applied it. */
  readonly applied: "no" | "auto" | "approved"
  readonly model: string
  readonly inputTokens: number
  readonly outputTokens: number
}
