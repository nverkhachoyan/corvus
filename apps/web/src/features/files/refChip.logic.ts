import { blockBookPages } from '../reader/annotate.logic.ts'
import { sectionSlug } from '../reader/book.logic.ts'
import { blockText } from '../reader/flags.logic.ts'

/** A book paragraph a ref cites: `book:ch06/09-the-statx-system-call.md#b4cbbea`. */
export type BlockRef = { path: string; block: string }

const BLOCK_REF_RE = /^[^:]+:(ch\d+\/[^#]+\.md)#(b[0-9a-f]{6,})$/
const HEADING_RE = /^#{1,6}\s+(.+?)\s*#*\s*$/m
const MAX_TITLE = 36

/** The book file and block a ref names, or null when it isn't a book paragraph. */
export function blockRef(ref: string): BlockRef | null {
  const m = BLOCK_REF_RE.exec(ref)
  return m?.[1] && m[2] ? { path: m[1], block: m[2] } : null
}

/** What a hover shows for a book paragraph: its section, printed page and Markdown. */
export type BlockPreview = {
  section: string | null
  page: number | null
  text: string | null
}

export function blockPreview(fileText: string, block: string): BlockPreview {
  const heading = HEADING_RE.exec(fileText)?.[1]
  return {
    section: heading ? plainInline(heading) : null,
    page: blockBookPages(fileText).get(block) ?? null,
    text: blockText(fileText, block),
  }
}

/**
 * A chip's label for a book paragraph: `The statx() System Call · p. 281` once the section is
 * read, and the section's name from its file (`The statx system call`) before that.
 */
export function blockChipLabel(ref: BlockRef, preview: BlockPreview | null): string {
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
