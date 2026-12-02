import type { BookFlagDto } from '@corvus/shared'
import { markedBlocks } from './book.logic.ts'

/**
 * Open flags of one section file, by block (ADR-0016). The section's own heading isn't drawn as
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
