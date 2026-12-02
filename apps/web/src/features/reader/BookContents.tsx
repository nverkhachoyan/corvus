import type { BookChapterDto, BookDto } from '@corvus/shared'
import { cn } from 'cn'
import { Check } from 'lucide-react'
import { useMemo } from 'react'
import { buttonVariants } from '@/components/ui/button'
import { useAsides, useBookFlags, useBookProgress } from '../../api/books.ts'
import { bookFigureUrl } from '../../api/client.ts'
import { useFile } from '../../api/files.ts'
import { useReextractChapter } from '../../api/ingest.ts'
import { formatRoute, navigate, useNotebookId } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { AsideList } from './Aside.tsx'
import { chapterLabel, frontParts, sectionSlug } from './book.logic.ts'
import { openFlagCounts, pageFlags, reasonSentence } from './flags.logic.ts'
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
  const progress = useBookProgress(book.id).data?.find((p) => p.chapter === chapter.id)
  const resume = chapter.sections.find((s) => s.file === progress?.lastFile) ?? null
  const first = chapter.sections[0]
  const opened = new Set(progress?.opened ?? [])

  const front = useFile(`${book.id}:${chapter.front}`).data?.text
  const parts = useMemo(() => (front === undefined ? null : frontParts(front)), [front])
  const markdown = useBookMarkdown(book, chapter, chapter.front, null, onCite)
  const label = chapterLabel(chapter.title)
  // Chapter asides, and any that hang from the front matter, show on this page.
  const asides = (useAsides(book.id, chapter.id).data ?? []).filter((a) => a.file === chapter.front)
  const flags = useBookFlags(book.id, chapter.id).data
  const flagCounts = useMemo(() => openFlagCounts(flags ?? []), [flags])
  const onPages = useMemo(() => pageFlags(flags ?? []), [flags])
  const toCheck = [...flagCounts.values()].reduce((n, c) => n + c, 0) + onPages.length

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
                className={cn(buttonVariants({ size: 'lg' }), 'reader-start')}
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
                    {(section.pages || flagCounts.get(section.file)) && (
                      <span className="reader-toc-meta">
                        {section.pages ? pagesLabel(section.pages) : ''}
                        {section.pages && flagCounts.get(section.file) ? ' · ' : ''}
                        {flagCounts.get(section.file)
                          ? `${flagCounts.get(section.file)} to check`
                          : ''}
                      </span>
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

          {onPages.length > 0 && (
            <div className="reader-body flag-pages">
              <h2>Pages to check</h2>
              <ul>
                {onPages.map((f) => (
                  <li key={f.id}>
                    {f.image ? (
                      <a
                        href={bookFigureUrl(notebookId, book.id, f.image)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Page {f.pdfPage} of the PDF
                      </a>
                    ) : (
                      `Page ${f.pdfPage} of the PDF`
                    )}
                    : {reasonSentence(f.reason)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="reader-note">
            {book.title}, {book.author}. The text is the book's own, as transcribed; anything Corvus
            adds is marked Corvus.
            {toCheck > 0 &&
              ` It was read from a PDF, and ${toCheck} place${toCheck === 1 ? '' : 's'} still need${toCheck === 1 ? 's' : ''} checking against the page.`}
          </p>
          {book.fromPdf && <ReextractChapter bookId={book.id} chapter={chapter.id} />}
        </article>
      </div>
    </div>
  )
}

/**
 * A PDF book's chapter can be extracted again (ADR-0018): a job from the book's own PDF, whose
 * page opens to check the range before the chapter is replaced.
 */
function ReextractChapter({ bookId, chapter }: { bookId: string; chapter: string }) {
  const notebookId = useNotebookId()
  const reextract = useReextractChapter(notebookId, bookId)
  return (
    <div className="book-reextract">
      <button
        type="button"
        className="book-reextract-button"
        disabled={reextract.isPending}
        onClick={() =>
          reextract.mutate(chapter, {
            onSuccess: (job) => void navigate({ view: 'pdf', jobId: job.id }),
          })
        }
      >
        {reextract.isPending ? 'Preparing…' : 'Extract this chapter again from the PDF'}
      </button>
      {reextract.error && <StateLine error>{reextract.error.message}</StateLine>}
    </div>
  )
}
