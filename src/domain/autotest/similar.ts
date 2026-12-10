// "Did you mean …?" for failure messages: the closest visible text to what a
// script asked for. Pure.

const distance = (a: string, b: string): number => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0] as number
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const current = row[j] as number
      row[j] = Math.min(current + 1, (row[j - 1] as number) + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1))
      previous = current
    }
  }
  return row[b.length] as number
}

const normalize = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase()

/**
 * The candidate closest to `wanted`, if any is reasonably close: it contains
 * the wanted text (or is contained in it), or differs by at most a third of
 * the longer of the two. Ties go to the earlier candidate.
 */
export const closestMatch = (wanted: string, candidates: ReadonlyArray<string>): string | undefined => {
  const target = normalize(wanted)
  if (target === "") return undefined
  let best: { readonly text: string; readonly score: number } | undefined
  for (const candidate of candidates) {
    const text = candidate.replace(/\s+/g, " ").trim()
    const normalized = normalize(text)
    if (normalized === "" || normalized === target || text.length > 120) continue
    const contains = normalized.includes(target) || target.includes(normalized)
    const score = contains ? 0.5 : distance(target, normalized)
    if (!contains && score > Math.max(2, Math.floor(Math.max(target.length, normalized.length) / 3))) continue
    if (best === undefined || score < best.score) best = { text, score }
  }
  return best?.text
}
