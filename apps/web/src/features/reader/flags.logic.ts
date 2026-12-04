import type { BookFixDto, BookFlagDto } from '@corvus/shared'
import { markedBlocks } from './book.logic.ts'

/**
 * Open flags of one section file, by block. The section's own heading isn't drawn as
 * a block, so its flags go under the page title, where its asides go too.
 */
export function openFlagsByBlock(
  flags: readonly BookFlagDto[],
  file: string,
): Map<string, BookFlagDto[]> {
  const map = new Map<string, BookFlagDto[]>()
  for (const flag of flags) {
    if (flag.status !== 'open' || flag.file !== file || !flag.block) continue
    map.set(flag.block, [...(map.get(flag.block) ?? []), flag])
  }
  return map
}

/** A section file's saved fixes, by the block each wrote; the latest per block. */
export function fixesByBlock(fixes: readonly BookFixDto[], file: string): Map<string, BookFixDto> {
  const map = new Map<string, BookFixDto>()
  for (const fix of fixes) if (fix.file === file) map.set(fix.block, fix)
  return map
}

/** Open flags with no block to sit on: on a page as a whole, or on a block that's gone. */
export function pageFlags(flags: readonly BookFlagDto[]): BookFlagDto[] {
  return flags.filter((f) => f.status === 'open' && f.file === null)
}

/** How many open flags each section file has. */
export function openFlagCounts(flags: readonly BookFlagDto[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const f of flags) {
    if (f.status === 'open' && f.file) counts.set(f.file, (counts.get(f.file) ?? 0) + 1)
  }
  return counts
}

/** The Markdown of one block of a reading-copy file, as the fix view edits it. */
export function blockText(fileText: string, block: string): string | null {
  return markedBlocks(fileText).find((b) => b.id === block)?.text ?? null
}

/** A block that is one figure and nothing else. */
const FIGURE_ONLY = /^!\[[^\]]*\]\([^)]*\)$/

/**
 * The block above one in its section file, as the fix view can join it: none for the section's
 * first block, and none when the block above is a heading or a figure.
 */
export function blockAbove(fileText: string, block: string): { id: string; text: string } | null {
  const blocks = markedBlocks(fileText)
  const k = blocks.findIndex((b) => b.id === block)
  const above = k > 0 ? blocks[k - 1] : undefined
  if (!above || /^ {0,3}#{1,6}(\s|$)/.test(above.text) || FIGURE_ONLY.test(above.text)) {
    return null
  }
  return { id: above.id, text: above.text }
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/**
 * Two blocks the PDF broke apart, joined as a first draft: a paragraph runs on after a space;
 * a code block split in two loses the fences between its halves; text under a code block goes
 * inside it, before its closing fence, without the backticks of its inline code (Markdown can't
 * go on after a closing fence on its line).
 */
export function joinBlockTexts(above: string, below: string): string {
  const top = above.replace(/\s+$/, '')
  const bottom = below.replace(/^\s+/, '')
  const topLines = top.split('\n')
  const bottomLines = bottom.split('\n')
  const close = topLines.at(-1) ?? ''
  const open = bottomLines[0] ?? ''
  const fenced = topLines.length > 1 && FENCE.test(close)
  if (fenced && FENCE.test(open) && bottomLines.length > 1) {
    return [...topLines.slice(0, -1), ...bottomLines.slice(1)].join('\n')
  }
  if (fenced) {
    const unwrapped = bottomLines.map((l) => l.replace(/`([^`\n]+)`/g, '$1'))
    return [...topLines.slice(0, -1), ...unwrapped, close].join('\n')
  }
  return `${top} ${bottom}`
}

/**
 * The PDF page each block sits on, from the `full-pdf-page` marker above it. A printed
 * `book-page` is not a PDF page. The page stays until the next marker, so every block on that
 * page is included.
 */
export function blockPdfPages(text: string): Map<string, number> {
  const pages = new Map<string, number>()
  let page: number | null = null
  for (const line of text.split('\n')) {
    const marker = /^<!--.*?full-pdf-page:\s*(\d+).*?-->$/.exec(line.trim())
    if (marker?.[1]) {
      page = Number(marker[1])
      continue
    }
    const id = /^<!-- b:([0-9a-f]+) -->$/.exec(line)?.[1]
    if (id && page !== null) pages.set(`b${id}`, page)
  }
  return pages
}

/** The first `full-pdf-page` in a section, for the header's page button. */
export function firstPdfPage(text: string): number | null {
  const marker = /<!--.*?full-pdf-page:\s*(\d+).*?-->/.exec(text)
  const page = marker?.[1]
  return page ? Number(page) : null
}

/** The PDF pages a block's flags point at, in order, without repeats. */
export function flagPages(flags: readonly BookFlagDto[]): { page: number; image: string | null }[] {
  const seen = new Map<number, string | null>()
  for (const f of [...flags].sort((a, b) => a.pdfPage - b.pdfPage)) {
    if (!seen.has(f.pdfPage)) seen.set(f.pdfPage, f.image)
  }
  return [...seen].map(([page, image]) => ({ page, image }))
}

/** A flag's reason as one sentence for a reader: its first letter up, a full stop at the end. */
export function reasonSentence(reason: string): string {
  const t = reason.trim()
  if (!t) return ''
  const s = t[0]?.toUpperCase() + t.slice(1)
  return /[.!?”"]$/.test(s) ? s : `${s}.`
}

export type DiffLine = { kind: 'same' | 'del' | 'add'; text: string }

/**
 * A line diff of two texts (longest common subsequence), cut to the changed lines with `context`
 * unchanged lines around each run; a gap between runs is one `same` line of `…`.
 */
export function lineDiff(before: string, after: string, context = 1): DiffLine[] {
  const a = before.replace(/\n+$/, '').split('\n')
  const b = after.replace(/\n+$/, '').split('\n')
  // lcs[i][j]: the common subsequence length of a[i..] and b[j..].
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    const row = lcs[i] ?? []
    const below = lcs[i + 1] ?? []
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? (below[j + 1] ?? 0) + 1 : Math.max(below[j] ?? 0, row[j + 1] ?? 0)
    }
  }
  const all: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      all.push({ kind: 'same', text: a[i++] ?? '' })
      j++
    } else if (
      i < a.length &&
      (j >= b.length || (lcs[i + 1]?.[j] ?? 0) >= (lcs[i]?.[j + 1] ?? 0))
    ) {
      all.push({ kind: 'del', text: a[i++] ?? '' })
    } else {
      all.push({ kind: 'add', text: b[j++] ?? '' })
    }
  }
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
