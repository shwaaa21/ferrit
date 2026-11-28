import { createAuthClient } from "better-auth/client"

/** Same-origin vanilla client; served UI and API share an origin in preview/prod. */
export const authClient = createAuthClient()
