import type { BookDto, ReadingContext, ReadingProgressDto } from '@corvus/shared'
import type { BookAt } from '../../state/route.ts'
import { sectionSlug } from './book.logic.ts'

/**
 * What the Reader has open, for the side chat's turns (M17): the book and chapter, the section's
 * file, and the paragraph in view (the one a link landed on, else the one at the top of the
 * screen when the reader last scrolled there). Null off a chapter.
 */
export function readingContext(
  place: { bookId: string; chapter: string | null; section: string | null; at: BookAt | null },
  book: BookDto | undefined,
  progress: readonly ReadingProgressDto[] | undefined,
): ReadingContext | null {
  const chapter = book?.chapters.find((c) => c.id === place.chapter)
  if (!chapter) return null
  const file = place.section
    ? (chapter.sections.find((s) => sectionSlug(s.file) === place.section)?.file ?? null)
    : null
  const saved = progress?.find((p) => p.chapter === chapter.id)
  const block =
    place.at && 'block' in place.at
      ? place.at.block
      : file && saved?.lastFile === file
        ? saved.block
        : null
  return { bookId: place.bookId, chapter: chapter.id, section: file, block }
}
