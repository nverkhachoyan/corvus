import type { BookChapterDto, BookDto } from '@corvus/shared'
import { Check } from 'lucide-react'
import { useMemo } from 'react'
import { useAsides } from '../../api/books.ts'
import { useFile } from '../../api/files.ts'
import { formatRoute, useNotebookId } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { AsideList } from './Aside.tsx'
import { bookProgressId, chapterLabel, frontParts, sectionSlug } from './book.logic.ts'
import { loadProgress } from './progress.ts'
import { pagesLabel } from './reader.logic.ts'
import { useBookMarkdown } from './useBookMarkdown.ts'

/**
 * A chapter's first page: its title, the book's opening paragraphs, where you left off, and its
 * sections in reading order with their printed pages.
 */
export function BookContents({
  book,
  chapter,
  onCite,
}: {
  book: BookDto
  chapter: BookChapterDto
  onCite: (ref: string) => void
}) {
  const notebookId = useNotebookId()
  const sectionHref = (file: string) =>
    formatRoute(
      { view: 'book', bookId: book.id, chapter: chapter.id, section: sectionSlug(file), at: null },
      notebookId,
    )
  const progress = useMemo(
    () => loadProgress(bookProgressId(book.id, chapter.id)),
    [book.id, chapter.id],
  )
  const resume = chapter.sections.find((s) => s.file === progress.lastFile) ?? null
  const first = chapter.sections[0]
  const opened = new Set(progress.opened)

  const front = useFile(`${book.id}:${chapter.front}`).data?.text
  const parts = useMemo(() => (front === undefined ? null : frontParts(front)), [front])
  const markdown = useBookMarkdown(book, chapter, chapter.front, null, onCite)
  const label = chapterLabel(chapter.title)
  // Chapter asides, and any that hang from the front matter, show on this page.
  const asides = (useAsides(book.id, chapter.id).data ?? []).filter((a) => a.file === chapter.front)

  return (
    <div className="reader-scroll">
      <div className="reader-layout">
        <article className="reader-page reader-contents">
          <p className="reader-kicker">
            {book.title}
            {chapter.pages ? ` · ${pagesLabel(chapter.pages)}` : ''}
          </p>
          <h1 className="reader-title">
            {label.number && <span className="book-chapter-num">Chapter {label.number}</span>}
            {label.title}
          </h1>

          <div className="reader-contents-actions">
            {(resume ?? first) && (
              <a
                className="btn btn--primary reader-start"
                href={sectionHref((resume ?? first)?.file ?? '')}
              >
                {resume ? `Continue: ${resume.title}` : 'Start reading'}
              </a>
            )}
          </div>

          {parts?.intro && (
            <div className="reader-body book-intro">
              <Markdown
                content={parts.intro}
                sourceIds={markdown.sourceIds}
                activeRef={null}
                onSelectRef={markdown.onSelectRef}
                book={markdown.options}
              />
            </div>
          )}

          {asides.length > 0 && (
            <div className="reader-body">
              <AsideList asides={asides} sourceIds={markdown.sourceIds} onCite={onCite} />
            </div>
          )}

          <ol className="reader-toc">
            {chapter.sections.map((section, i) => (
              <li key={section.file}>
                <a
                  className="reader-toc-row"
                  href={sectionHref(section.file)}
                  aria-current={section.file === resume?.file ? 'true' : undefined}
                >
                  <span className="reader-toc-num tabular">{i + 1}</span>
                  <span className="reader-toc-text">
                    <span className="reader-toc-title">{section.title}</span>
                    {section.pages && (
                      <span className="reader-toc-meta">{pagesLabel(section.pages)}</span>
                    )}
                  </span>
                  {opened.has(section.file) && (
                    <span className="reader-toc-read">
                      <Check size={14} aria-hidden="true" />
                      <span className="sr-only">opened</span>
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ol>

          <p className="reader-note">
            {book.title}, {book.author}. The text is the book's own, as transcribed; anything Corvus
            adds is marked Corvus.
          </p>
        </article>
      </div>
    </div>
  )
}
