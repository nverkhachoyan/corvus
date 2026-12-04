import { blockBookPages } from '../reader/annotate.logic.ts'
import { markedBlocks, sectionSlug } from '../reader/book.logic.ts'
import { blockText } from '../reader/flags.logic.ts'

/**
 * A ref into a book's section file: a paragraph (`#b4cbbea`), lines (`#L89-92`) or the whole
 * section, e.g. `book:ch06/09-the-statx-system-call.md#b4cbbea`.
 */
export type BookRef = {
  path: string
  block: string | null
  lines: { start: number; end: number } | null
}

const BOOK_REF_RE =
  /^[^:]+:(ch\d+\/[^#]+\.md)(?:#(?:L([1-9]\d*)(?:-L?([1-9]\d*))?|(b[0-9a-f]{6,})))?$/
const HEADING_RE = /^#{1,6}\s+(.+?)\s*#*\s*$/m
const PAGE_RE = /^<!--[\s\S]*?book-page:\s*(\d+)[\s\S]*?-->$/
const MARKUP_LINE_RE = /^(<!--.*-->|<a id="[^"]*"><\/a>)$/
const MAX_TITLE = 36

/** The book file and place a ref names, or null when it isn't a book section's file. */
export function bookRef(ref: string): BookRef | null {
  const m = BOOK_REF_RE.exec(ref)
  const path = m?.[1]
  if (!m || !path) return null
  const [, , start, end, block] = m
  if (block) return { path, block, lines: null }
  if (start) {
    const lines = { start: Number(start), end: end ? Number(end) : Number(start) }
    return lines.end >= lines.start ? { path, block: null, lines } : null
  }
  return { path, block: null, lines: null }
}

/** What a hover shows for a book ref: its section, printed page and Markdown. */
export type BookPreview = {
  section: string | null
  page: number | null
  text: string | null
}

/** `startPage` is the printed page the file opens on, from the files before it. */
export function bookPreview(
  fileText: string,
  ref: BookRef,
  startPage: number | null = null,
): BookPreview {
  const heading = HEADING_RE.exec(fileText)?.[1]
  const section = heading ? plainInline(heading) : null
  if (ref.block) {
    return {
      section,
      page: blockBookPages(fileText, startPage).get(ref.block) ?? null,
      text: blockText(fileText, ref.block),
    }
  }
  const lines = fileText.split('\n')
  if (ref.lines) {
    const picked = lines
      .slice(ref.lines.start - 1, ref.lines.end)
      .filter((line) => !MARKUP_LINE_RE.test(line.trim()))
      .join('\n')
      .trim()
    return { section, page: pageAtLine(lines, ref.lines.start, startPage), text: picked || null }
  }
  const opening = markedBlocks(fileText).find((b) => b.text !== '' && !b.text.startsWith('#'))
  return { section, page: null, text: opening?.text ?? null }
}

/** The printed page a line sits on: the last page marker at or before it. */
function pageAtLine(
  lines: readonly string[],
  line: number,
  startPage: number | null,
): number | null {
  let page = startPage
  for (let i = 0; i < Math.min(line, lines.length); i++) {
    const marked = PAGE_RE.exec((lines[i] ?? '').trim())?.[1]
    if (marked) page = Number(marked)
  }
  return page
}

/**
 * A chip's label for a book ref: `The statx() System Call · p. 281` once the section is read,
 * and the section's name from its file (`The statx system call`) before that.
 */
export function bookChipLabel(ref: BookRef, preview: BookPreview | null): string {
  const title = preview?.section ?? slugTitle(ref.path)
  const short = title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1).trimEnd()}…` : title
  return preview?.page != null ? `${short} · p. ${preview.page}` : short
}

function slugTitle(path: string): string {
  const slug = sectionSlug(path)
  if (!slug) return path.split('/')[0] ?? path
  const words = slug.replace(/-/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Inline Markdown as plain text: `**statx()**` and `` `statx()` `` read as statx(). */
function plainInline(text: string): string {
  return text.replace(/[*_`]/g, '').trim()
}
