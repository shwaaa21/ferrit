import { DateTime } from "effect"

export const toIso = (dt: DateTime.Utc): string => DateTime.toDateUtc(dt).toISOString()

export const fromIso = (iso: string): DateTime.Utc => DateTime.makeUnsafe(new Date(iso))
