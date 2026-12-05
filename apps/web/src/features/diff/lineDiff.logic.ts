export type DiffLine = { kind: 'same' | 'del' | 'add'; text: string }

/** Past this many cells, the changed middle is shown as removed then added, not matched up. */
const MAX_LCS_CELLS = 4_000_000

function lines(text: string): string[] {
  const trimmed = text.replace(/\n+$/, '')
  return trimmed === '' ? [] : trimmed.split('\n')
}

/** Matches up `a` and `b` line by line (longest common subsequence). */
function lcsDiff(a: readonly string[], b: readonly string[]): DiffLine[] {
  if (a.length * b.length > MAX_LCS_CELLS) {
    return [
      ...a.map((text): DiffLine => ({ kind: 'del', text })),
      ...b.map((text): DiffLine => ({ kind: 'add', text })),
    ]
  }
  // lcs[i][j]: the common subsequence length of a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    const row = lcs[i] ?? []
    const below = lcs[i + 1] ?? []
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0)
    }
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i++] ?? '' })
      j++
    } else if (
      i < a.length &&
      (j >= b.length || (lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0))
    ) {
      out.push({ kind: 'del', text: a[i++] ?? '' })
    } else {
      out.push({ kind: 'add', text: b[j++] ?? '' })
    }
  }
  return out
}

/**
 * A line diff of two texts, cut to the changed lines with `context` unchanged lines around
 * each run; a gap between runs is one `same` line of `…`. The common start and end are set
 * aside first, so a small edit to a long file stays cheap.
 */
export function lineDiff(before: string, after: string, context = 1): DiffLine[] {
  const a = lines(before)
  const b = lines(after)
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++
  }
  const same = (text: string): DiffLine => ({ kind: 'same', text })
  const all: DiffLine[] = [
    ...a.slice(0, prefix).map(same),
    ...lcsDiff(a.slice(prefix, a.length - suffix), b.slice(prefix, b.length - suffix)),
    ...a.slice(a.length - suffix).map(same),
  ]
  const near = all.map((_, k) =>
    all.slice(Math.max(0, k - context), k + context + 1).some((l) => l.kind !== 'same'),
  )
  const out: DiffLine[] = []
  all.forEach((line, k) => {
    if (near[k]) out.push(line)
    else if (k > 0 && near[k - 1] && out.length > 0) out.push({ kind: 'same', text: '…' })
  })
  if (out.at(-1)?.text === '…' && out.at(-1)?.kind === 'same') out.pop()
  return out
}
