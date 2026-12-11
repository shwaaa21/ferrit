import type { KeepProblem } from "../routes.ts"

// What the playground says when a visitor signed in to keep a run and it
// couldn't be kept. The reason arrives in the URL (`/demo?kept=…`), because
// the sign-in page that learnt it is replaced as soon as the session loads.

/** One line, in the visitor's words, ending with what to do next. */
export const keepProblemMessage = (problem: KeepProblem): string => {
  switch (problem) {
    case "expired":
      return "That run has expired. Run the test again to keep it."
    case "claimed":
      return "That run has already been kept, so it's now one of your auto tests."
    case "visitor":
      return "That run was made in a different browser. Run the test again here to keep it."
    case "failed":
      return "That run couldn't be kept. Run the test again to keep it."
  }
}
