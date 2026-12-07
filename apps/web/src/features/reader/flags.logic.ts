import type { BookFixDto, BookFlagDto } from '@corvus/shared/books'
import { markedBlocks } from './book.logic.ts'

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

export function fixesByBlock(fixes: readonly BookFixDto[], file: string): Map<string, BookFixDto> {
  const map = new Map<string, BookFixDto>()
  for (const fix of fixes) if (fix.file === file) map.set(fix.block, fix)
  return map
}

export function pageFlags(flags: readonly BookFlagDto[]): BookFlagDto[] {
  return flags.filter((f) => f.status === 'open' && f.file === null)
}

export function openFlagCounts(flags: readonly BookFlagDto[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const f of flags) {
    if (f.status === 'open' && f.file) counts.set(f.file, (counts.get(f.file) ?? 0) + 1)
  }
  return counts
}

export function blockText(fileText: string, block: string): string | null {
  return markedBlocks(fileText).find((b) => b.id === block)?.text ?? null
}

const FIGURE_ONLY = /^!\[[^\]]*\]\([^)]*\)$/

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

// Merges split code fences, and moves text after a closing fence inside it (Markdown disallows inline continuation).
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

export function blockPdfPages(text: string, start: number | null = null): Map<string, number> {
  const pages = new Map<string, number>()
  let page = start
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

export function flagPages(flags: readonly BookFlagDto[]): { page: number; image: string | null }[] {
  const seen = new Map<number, string | null>()
  for (const f of [...flags].sort((a, b) => a.pdfPage - b.pdfPage)) {
    if (!seen.has(f.pdfPage)) seen.set(f.pdfPage, f.image)
  }
  return [...seen].map(([page, image]) => ({ page, image }))
}

export function reasonSentence(reason: string): string {
  const t = reason.trim()
  if (!t) return ''
  const s = t[0]?.toUpperCase() + t.slice(1)
  return /[.!?”"]$/.test(s) ? s : `${s}.`
}
