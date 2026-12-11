// A line-by-line diff of two scripts, for showing an AI's fix (docs/auto-tests.md
// §6.4) in the app and in alert emails. Longest common subsequence: scripts are
// short (tens of lines), so the quadratic table is fine.

export type DiffLine =
  | { readonly kind: "same"; readonly text: string }
  | { readonly kind: "removed"; readonly text: string }
  | { readonly kind: "added"; readonly text: string }

const linesOf = (text: string): ReadonlyArray<string> => text.replace(/\s+$/, "").split(/\r?\n/)

export const diffLines = (before: string, after: string): ReadonlyArray<DiffLine> => {
  const a = linesOf(before)
  const b = linesOf(after)
  // lcs[i][j]: length of the longest common subsequence of a[i..] and b[j..].
  const lcs: Array<Array<number>> = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = lcs[i] as Array<number>
      row[j] = a[i] === b[j] ? (lcs[i + 1]?.[j + 1] ?? 0) + 1 : Math.max(lcs[i + 1]?.[j] ?? 0, row[j + 1] ?? 0)
    }
  }
  const out: Array<DiffLine> = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] as string })
      i++
      j++
    } else if ((lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0)) {
      out.push({ kind: "removed", text: a[i] as string })
      i++
    } else {
      out.push({ kind: "added", text: b[j] as string })
      j++
    }
  }
  for (; i < a.length; i++) out.push({ kind: "removed", text: a[i] as string })
  for (; j < b.length; j++) out.push({ kind: "added", text: b[j] as string })
  return out
}

/** Only the changes, each with one line of context either side; for emails. */
export const changedLines = (diff: ReadonlyArray<DiffLine>): ReadonlyArray<DiffLine> =>
  diff.filter((line, index) =>
    line.kind !== "same" || diff[index - 1]?.kind !== undefined && diff[index - 1]?.kind !== "same" || diff[index + 1]?.kind !== undefined && diff[index + 1]?.kind !== "same"
  )
