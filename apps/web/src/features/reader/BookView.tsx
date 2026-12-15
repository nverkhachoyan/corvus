import './reader.css'
import './book.css'
import { type ReactNode, useEffect, useState } from 'react'
import { useBook } from '../../api/books.ts'
import { useBlockFile, useFile } from '../../api/files.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { useReadingStore } from '../../state/reading.ts'
import { type BookAt, navigate } from '../../state/route.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import { BookChapter } from './BookChapter.tsx'
import { BookContents } from './BookContents.tsx'
import { BookSection } from './BookSection.tsx'
import { sectionSlug } from './book.logic.ts'
import { CitationSheet } from './CitationSheet.tsx'
import { movedBlockRef, movedBlockRoute } from './movedBlock.logic.ts'

/**
 * The Reader on a book Corvus keeps: a chapter's contents or one section, or the whole chapter
 * on one page when the reader chose to read that way.
 */
export function BookView({
  bookId,
  chapter,
  section,
  at,
}: {
  bookId: string
  /** Null opens the book's first chapter. */
  chapter: string | null
  section: string | null
  at: BookAt | null
}) {
  const bookQuery = useBook(bookId)
  const [citedRef, setCitedRef] = useState<string | null>(null)
  const mode = useReadingStore((s) => s.mode)

  // A cited source belongs to the page that cited it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes the sheet when the page changes
  useEffect(() => setCitedRef(null), [bookId, chapter, section])

  const book = bookQuery.data
  const current = book
    ? chapter === null
      ? book.chapters[0]
      : book.chapters.find((c) => c.id === chapter)
    : undefined

  const sectionFile = current?.sections.find((s) => sectionSlug(s.file) === section)?.file
  const sectionText = useFile(book && sectionFile ? `${book.id}:${sectionFile}` : null).data?.text
  const asked = book && current ? movedBlockRef(book.id, current, section, at, sectionText) : null
  const found = useBlockFile(asked).data
  useEffect(() => {
    if (!asked || !found || !at || !('block' in at)) return
    const next = movedBlockRoute(bookId, asked, found.path, at.block)
    if (next) void navigate(next, { replace: true })
  }, [asked, found, at, bookId])

  let page: ReactNode
  if (!book) {
    page = bookQuery.error ? (
      <StateLine className="reader-state" error onRetry={() => void bookQuery.refetch()}>
        {queryErrorMessage(bookQuery.error, 'Could not open this book')}
      </StateLine>
    ) : (
      <StateLine className="reader-state">Opening the book…</StateLine>
    )
  } else if (!current) {
    page = (
      <StateLine className="reader-state" error>
        This book has no chapter {chapter}.
      </StateLine>
    )
  }

  return (
    <section className="reader" aria-label={book?.title ?? 'Book'}>
      {page || !book || !current ? (
        <div className="reader-scroll">
          <div className="reader-layout">
            <div className="reader-page">{page}</div>
          </div>
        </div>
      ) : mode === 'chapter' ? (
        <BookChapter
          key={`${book.id}/${current.id}`}
          book={book}
          chapter={current}
          slug={section}
          at={at}
          onCite={setCitedRef}
        />
      ) : section === null ? (
        <BookContents book={book} chapter={current} onCite={setCitedRef} />
      ) : (
        <BookSection book={book} chapter={current} slug={section} at={at} onCite={setCitedRef} />
      )}
      <CitationSheet
        refString={citedRef}
        onChangeRef={setCitedRef}
        onClose={() => setCitedRef(null)}
      />
    </section>
  )
}
