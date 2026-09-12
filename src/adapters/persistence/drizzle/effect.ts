import { Effect } from "effect"
import { RepositoryError } from "../../../domain/errors.ts"

/** Lifts a drizzle/pg promise into an Effect with a typed RepositoryError. */
export const attempt = <A>(operation: string, run: () => Promise<A>): Effect.Effect<A, RepositoryError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new RepositoryError({ cause, operation }),
  })
