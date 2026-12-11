import { type Layer, Redacted } from "effect"
import { EmailService } from "../../application/EmailService.ts"
import { ResendEmailService } from "./ResendEmailService.ts"

// Which email sender a process uses. Without a provider, email goes to the
// log (development). Add a provider here, and an adapter beside this file.

export type EmailOptions =
  | { readonly kind: "console" }
  | { readonly kind: "resend"; readonly apiKey: Redacted.Redacted<string>; readonly from: string }

/** RESEND_API_KEY and EMAIL_FROM. A key without a usable sender stops the process at start-up. */
export const emailOptionsFromEnv = (env: Readonly<Record<string, string | undefined>>): EmailOptions => {
  const key = env["RESEND_API_KEY"]?.trim() ?? ""
  if (key === "") return { kind: "console" }
  const from = env["EMAIL_FROM"]?.trim() ?? ""
  if (!from.includes("@")) {
    throw new Error("RESEND_API_KEY is set, so EMAIL_FROM needs a sender on a domain verified in Resend, e.g. \"Ferrit <alerts@example.com>\"")
  }
  return { kind: "resend", apiKey: Redacted.make(key), from }
}

export const emailLayer = (options: EmailOptions | undefined): Layer.Layer<EmailService> =>
  options?.kind === "resend"
    ? ResendEmailService.layer({ apiKey: options.apiKey, from: options.from })
    : EmailService.layerConsole
