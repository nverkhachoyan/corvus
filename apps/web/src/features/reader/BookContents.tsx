import type {
  AnnotationDto,
  BookChapterDto,
  BookDto,
  BookFixDto,
  BookFlagDto,
} from '@corvus/shared/books'
import { cn } from 'cn'
import { Check } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { buttonVariants } from '@/components/ui/button'
import { useAnnotations } from '../../api/annotations.ts'
import { useAsides, useBookFlags, useBookProgress } from '../../api/books.ts'
import { bookFigureUrl } from '../../api/client.ts'
import { useFile } from '../../api/files.ts'
import { useReextractChapter } from '../../api/ingest.ts'
import { sendToChat } from '../../state/draft.ts'
import { switchReadingMode } from '../../state/reading.ts'
import { formatRoute, navigate, useNotebookId } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { useAnnotationMarks } from './Annotations.tsx'
import { AsideList } from './Aside.tsx'
import {
  annotationsByBlock,
  blockBookPages,
  explorePrompt,
  passageContext,
} from './annotate.logic.ts'
import { BlockActions, type BlockTarget } from './BlockActions.tsx'
import { chapterLabel, frontCopy, markedBlocks, sectionSlug } from './book.logic.ts'
import { PageSheet } from './Flags.tsx'
import { blockPdfPages, openFlagCounts, pageFlags, reasonSentence } from './flags.logic.ts'
import { ReadingModeToggle } from './ReadingModeToggle.tsx'
import { pagesLabel } from './reader.logic.ts'
import { type StudyRows, useBookMarkdown } from './useBookMarkdown.ts'
import { useStudyRows } from './useStudyRows.ts'

const EMPTY_MARKS: readonly AnnotationDto[] = []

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

  const label = chapterLabel(chapter.title)
  const flags = useBookFlags(book.id, chapter.id).data

  // The opening's paragraphs have the same actions as a section's.
  const front = useFile(`${book.id}:${chapter.front}`).data?.text
  const frontFiles = useMemo(() => [chapter.front], [chapter.front])
  const marks = useAnnotations({ source: book.id, chapter: chapter.id }).data ?? EMPTY_MARKS
  const byBlock = useMemo(() => annotationsByBlock(marks, chapter.front), [marks, chapter.front])
  const { study, edit } = useStudyRows(book.id, marks, frontFiles)
  const bookPages = useMemo(() => blockBookPages(front ?? ''), [front])
  const pdfPages = useMemo(() => blockPdfPages(front ?? ''), [front])
  const [pdfPage, setPdfPage] = useState<number | null>(null)
  const pageRef = useRef<HTMLElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  useAnnotationMarks(bodyRef, byBlock)
  const passage = (target: BlockTarget) =>
    passageContext(
      `${book.id}:${chapter.front}#${target.block}`,
      label.title,
      bookPages.get(target.block),
      target.block,
      target.quote,
    )

  return (
    <div className="reader-scroll">
      <div className="reader-layout">
        <article className="reader-page reader-contents book-page-layout" ref={pageRef}>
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
            <ReadingModeToggle onSwitch={(mode) => switchReadingMode(mode, 'top')} />
          </div>

          <div ref={bodyRef}>
            <ChapterIntro
              book={book}
              chapter={chapter}
              onCite={onCite}
              study={study.get(chapter.front)}
            />
          </div>

          {front !== undefined && (
            <BlockActions
              bodyRef={bodyRef}
              pageRef={pageRef}
              pdfPage={(block) => pdfPages.get(block)}
              bookPage={(block) => bookPages.get(block)}
              onAsk={(target) => sendToChat('', { send: false, context: [passage(target)] })}
              onTag={(target) => edit(chapter.front, { ...target, id: null })}
              onExplore={(target) =>
                sendToChat(explorePrompt(target.quote), { send: true, context: [passage(target)] })
              }
              onPdf={setPdfPage}
            />
          )}

          <PageSheet
            bookId={book.id}
            page={pdfPage}
            fromPdf={book.fromPdf}
            onClose={() => setPdfPage(null)}
          />

          <ChapterToc
            book={book}
            chapter={chapter}
            flags={flags}
            current={resume?.file ?? null}
            sectionHref={sectionHref}
          />

          <ChapterNote book={book} chapter={chapter} flags={flags} />
        </article>
      </div>
    </div>
  )
}

/**
 * The book's opening paragraphs of a chapter, each block with its asides and the learner's
 * marks under it, then the asides on the chapter as a whole.
 */
export function ChapterIntro({
  book,
  chapter,
  onCite,
  flags,
  fixes,
  showNotes = false,
  study,
}: {
  book: BookDto
  chapter: BookChapterDto
  onCite: (ref: string) => void
  flags?: readonly BookFlagDto[]
  fixes?: readonly BookFixDto[]
  showNotes?: boolean
  study?: StudyRows
}) {
  const front = useFile(`${book.id}:${chapter.front}`).data?.text
  const copy = useMemo(() => (front === undefined ? null : frontCopy(front)), [front])
  const shownBlocks = useMemo(
    () => new Set(copy === null ? [] : markedBlocks(copy).map((b) => b.id)),
    [copy],
  )
  // Asides on a paragraph of the opening show under it; the rest (on the chapter's title or a
  // block left out) show after the opening.
  const allAsides = useAsides(book.id, chapter.id).data
  const { inline, loose } = useMemo(() => {
    const own = (allAsides ?? []).filter((a) => a.file === chapter.front)
    return {
      inline: own.filter((a) => shownBlocks.has(a.block)),
      loose: own.filter((a) => !shownBlocks.has(a.block)),
    }
  }, [allAsides, chapter.front, shownBlocks])
  const markdown = useBookMarkdown(
    book,
    chapter,
    chapter.front,
    null,
    onCite,
    inline,
    flags,
    showNotes,
    study,
    fixes,
  )
  return (
    <>
      {copy && (
        <div className="reader-body book-body book-intro">
          <Markdown
            content={copy}
            sourceIds={markdown.sourceIds}
            activeRef={null}
            onSelectRef={markdown.onSelectRef}
            book={markdown.options}
          />
        </div>
      )}

      {loose.length > 0 && (
        <div className="reader-body">
          <AsideList asides={loose} sourceIds={markdown.sourceIds} onCite={onCite} />
        </div>
      )}
    </>
  )
}

/**
 * A chapter's sections in reading order, with their printed pages, what's left to check in each,
 * and which have been opened. `onSection` keeps a click on the page (the whole-chapter page
 * scrolls to the section).
 */
export function ChapterToc({
  book,
  chapter,
  flags,
  current,
  sectionHref,
  onSection,
}: {
  book: BookDto
  chapter: BookChapterDto
  flags: readonly BookFlagDto[] | undefined
  /** The section marked as where the reader is. */
  current: string | null
  sectionHref: (file: string) => string
  onSection?: (index: number) => void
}) {
  const progress = useBookProgress(book.id).data?.find((p) => p.chapter === chapter.id)
  const opened = new Set(progress?.opened ?? [])
  const flagCounts = useMemo(() => openFlagCounts(flags ?? []), [flags])
  return (
    <ol className="reader-toc">
      {chapter.sections.map((section, i) => (
        <li key={section.file}>
          <a
            className="reader-toc-row"
            href={sectionHref(section.file)}
            aria-current={section.file === current ? 'true' : undefined}
            onClick={
              onSection
                ? (event) => {
                    event.preventDefault()
                    onSection(i)
                  }
                : undefined
            }
          >
            <span className="reader-toc-num tabular">{i + 1}</span>
            <span className="reader-toc-text">
              <span className="reader-toc-title">{section.title}</span>
              {(section.pages || flagCounts.get(section.file)) && (
                <span className="reader-toc-meta">
                  {section.pages ? pagesLabel(section.pages) : ''}
                  {section.pages && flagCounts.get(section.file) ? ' · ' : ''}
                  {flagCounts.get(section.file) ? `${flagCounts.get(section.file)} to check` : ''}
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
  )
}

/**
 * The foot of a chapter: PDF pages the extraction couldn't read, whose words these are, how
 * much is left to check, and for a PDF book the way to extract the chapter again.
 */
export function ChapterNote({
  book,
  chapter,
  flags,
}: {
  book: BookDto
  chapter: BookChapterDto
  flags: readonly BookFlagDto[] | undefined
}) {
  const notebookId = useNotebookId()
  const flagCounts = useMemo(() => openFlagCounts(flags ?? []), [flags])
  const onPages = useMemo(() => pageFlags(flags ?? []), [flags])
  const toCheck = [...flagCounts.values()].reduce((n, c) => n + c, 0) + onPages.length
  return (
    <>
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
    </>
  )
}

/**
 * A PDF book's chapter can be extracted again: a job from the book's own PDF, whose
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
