import { createAuthClient } from "better-auth/react"

/** Same-origin client; served UI and API share an origin in preview/prod. */
export const authClient = createAuthClient()
