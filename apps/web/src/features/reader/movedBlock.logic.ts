import type { BookChapterDto } from '@corvus/shared/books'
import type { BookAt, Route } from '../../state/route.ts'
import { sectionSlug } from './book.logic.ts'

/**
 * The ref to ask the server about when a cite names a block its section no longer holds (the
 * chapter was re-added or re-split since): the section, or the chapter's front when the section
 * is gone. Null while the section's text loads, and when the block is where the cite says.
 */
export function movedBlockRef(
  bookId: string,
  chapter: BookChapterDto,
  slug: string | null,
  at: BookAt | null,
  sectionText: string | undefined,
): string | null {
  if (!at || !('block' in at)) return null
  const section = chapter.sections.find((s) => sectionSlug(s.file) === slug)
  if (!section) return `${bookId}:${chapter.front}#${at.block}`
  if (sectionText === undefined || sectionText.includes(blockMarker(at.block))) return null
  return `${bookId}:${section.file}#${at.block}`
}

function blockMarker(block: string): string {
  return `<!-- b:${block.slice(1)} -->`
}

/** Where to send the Reader once the server found the block in `path`, or null to stay. */
export function movedBlockRoute(
  bookId: string,
  asked: string,
  path: string,
  block: string,
): Extract<Route, { view: 'book' }> | null {
  if (`${bookId}:${path}#${block}` === asked) return null
  const chapter = /^(ch\d+)\//.exec(path)?.[1]
  if (!chapter) return null
  const section = sectionSlug(path)
  return { view: 'book', bookId, chapter, section, at: section ? { block } : null }
}
