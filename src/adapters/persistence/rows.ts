import { DateTime } from "effect"

export const toIso = (dt: DateTime.Utc): string => DateTime.toDateUtc(dt).toISOString()

export const fromIso = (iso: string): DateTime.Utc => DateTime.makeUnsafe(new Date(iso))

export const toBool = (value: number): boolean => value !== 0

export const fromBool = (value: boolean): number => (value ? 1 : 0)
