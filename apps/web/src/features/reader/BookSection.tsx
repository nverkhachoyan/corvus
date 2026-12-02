import type { BookChapterDto, BookDto, BookFlagDto } from '@corvus/shared'
import { ArrowLeft, ArrowRight, Layers, ListChecks, MessageSquare } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAsides, useBookFlags } from '../../api/books.ts'
import { useFile } from '../../api/files.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { sendToChat } from '../../state/draft.ts'
import { type BookAt, formatRoute, useNotebookId } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { bookProgressId, sectionSlug } from './book.logic.ts'
import { FixSheet, PageSheet } from './Flags.tsx'
import { firstPdfPage, openFlagCounts } from './flags.logic.ts'
import { loadProgress, saveProgress } from './progress.ts'
import { anchorLine, pagesLabel, sectionHeadings, withScroll, withVisit } from './reader.logic.ts'
import { SectionNav } from './SectionNav.tsx'
import { takePendingAnchor, useBookMarkdown } from './useBookMarkdown.ts'

const SCROLL_SAVE_MS = 250
const EMPTY_FLAGS: readonly BookFlagDto[] = []

/** One section of a book, as transcribed, with the way back to the chapter and on. */
export function BookSection({
  book,
  chapter,
  slug,
  at,
  onCite,
}: {
  book: BookDto
  chapter: BookChapterDto
  slug: string
  at: BookAt | null
  onCite: (ref: string) => void
}) {
  const index = chapter.sections.findIndex((s) => sectionSlug(s.file) === slug)
  const section = chapter.sections[index]
  const prev = index > 0 ? chapter.sections[index - 1] : undefined
  const next = chapter.sections[index + 1]
  const file = section?.file ?? ''
  const ref = `${book.id}:${file}`
  const fileQuery = useFile(section ? ref : null)
  const text = fileQuery.data?.text
  const progressId = bookProgressId(book.id, chapter.id)
  const asides = useAsides(book.id, chapter.id).data
  const flags = useBookFlags(book.id, chapter.id).data ?? EMPTY_FLAGS
  const [showNotes, setShowNotes] = useState(false)
  const [pdfPage, setPdfPage] = useState<number | null>(null)
  const noteCount = openFlagCounts(flags).get(file) ?? 0
  const markdown = useBookMarkdown(
    book,
    chapter,
    file,
    section?.block ?? null,
    onCite,
    asides,
    flags,
    showNotes,
    text ?? '',
    setPdfPage,
  )
  const openGenerate = useDialogsStore((s) => s.openGenerate)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const saveTimer = useRef<number | null>(null)
  // The section's own heading is the page title, so its headings start below it.
  const headings = useMemo(() => (text ? sectionHeadings(text).slice(1) : []), [text])

  useEffect(() => {
    if (section) saveProgress(progressId, (p) => withVisit(p, file))
  }, [progressId, file, section])

  // Land on the block or cited lines, else an anchor a link asked for, else where this section
  // was left, else its top.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || text === undefined) return
    let target: HTMLElement | null = null
    if (at && 'block' in at) {
      target = el.querySelector<HTMLElement>(`.reader-body [data-block="${CSS.escape(at.block)}"]`)
    } else if (at) {
      const blocks = [...el.querySelectorAll<HTMLElement>('.reader-body [data-line]')]
      const line = anchorLine(
        blocks.map((b) => Number(b.dataset.line)),
        at.lines.start,
      )
      target = blocks.find((b) => Number(b.dataset.line) === line) ?? null
    }
    if (target) {
      target.scrollIntoView({ block: 'center' })
      target.classList.add('reader-cited')
      return
    }
    const anchor = takePendingAnchor()
    const anchored = anchor
      ? el.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(anchor)}"]`)
      : null
    if (anchored) {
      anchored.scrollIntoView({ block: 'start' })
      return
    }
    el.scrollTop = loadProgress(progressId).scroll[file] ?? 0
  }, [progressId, file, text, at])

  useEffect(
    () => () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    },
    [],
  )

  const handleScroll = useCallback(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      const y = scrollRef.current?.scrollTop ?? 0
      saveProgress(progressId, (p) => withScroll(p, file, y))
    }, SCROLL_SAVE_MS)
  }, [progressId, file])

  const notebookId = useNotebookId()
  const contentsHref = formatRoute(
    { view: 'book', bookId: book.id, chapter: chapter.id, section: null, at: null },
    notebookId,
  )
  const sectionHref = (f: string) =>
    formatRoute(
      { view: 'book', bookId: book.id, chapter: chapter.id, section: sectionSlug(f), at: null },
      notebookId,
    )

  function scrollToHeading(headingSlug: string): void {
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(headingSlug)}"]`)
      ?.scrollIntoView({ block: 'start' })
  }

  if (!section) {
    return (
      <div className="reader-scroll">
        <div className="reader-layout">
          <article className="reader-page">
            <StateLine className="reader-state" error>
              This chapter has no section {slug}.
            </StateLine>
            <a href={contentsHref}>Back to the contents</a>
          </article>
        </div>
      </div>
    )
  }

  return (
    <div className="reader-scroll" ref={scrollRef} onScroll={handleScroll}>
      <div className="reader-layout reader-layout--nav">
        <SectionNav
          chapter={chapter}
          current={index}
          headings={headings}
          scrollRef={scrollRef}
          contentsHref={contentsHref}
          sectionHref={sectionHref}
          onHeading={scrollToHeading}
        />
        <article className="reader-page book-page-layout">
          <header className="reader-head">
            <a className="reader-kicker reader-kicker-link" href={contentsHref}>
              {chapter.title}
            </a>
            <p className="reader-kicker">
              Section {index + 1} of {chapter.sections.length}
              {section.pages ? ` · ${pagesLabel(section.pages)}` : ''}
            </p>
            <h1 className="reader-title">{section.title}</h1>
          </header>

          <div className="reader-actions">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => sendToChat(`About the book section \`${ref}\`: `, { send: false })}
            >
              <MessageSquare size={15} aria-hidden="true" />
              <span>Ask</span>
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => openGenerate('quiz', ref)}
            >
              <ListChecks size={15} aria-hidden="true" />
              <span>Quiz</span>
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => openGenerate('flashcards', ref)}
            >
              <Layers size={15} aria-hidden="true" />
              <span>Cards</span>
            </button>
            {noteCount > 0 && (
              <button
                type="button"
                className="btn btn--ghost"
                aria-pressed={showNotes}
                onClick={() => setShowNotes((shown) => !shown)}
              >
                <span>
                  {noteCount} extraction {noteCount === 1 ? 'note' : 'notes'}
                </span>
              </button>
            )}
            {text !== undefined && firstPdfPage(text) !== null && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => setPdfPage(firstPdfPage(text))}
              >
                View PDF page
              </button>
            )}
          </div>

          <div className="reader-body book-body">
            {fileQuery.isPending && <StateLine className="reader-state">Loading…</StateLine>}
            {fileQuery.error && (
              <StateLine className="reader-state" error>
                {queryErrorMessage(fileQuery.error, 'Could not load this section')}
              </StateLine>
            )}
            {text !== undefined && (
              <Markdown
                content={text}
                sourceIds={markdown.sourceIds}
                activeRef={null}
                onSelectRef={markdown.onSelectRef}
                book={markdown.options}
              />
            )}
          </div>

          <PageSheet bookId={book.id} page={pdfPage} onClose={() => setPdfPage(null)} />

          <nav className="reader-pager" aria-label="Sections">
            {prev ? (
              <a className="reader-pager-link" href={sectionHref(prev.file)}>
                <span className="reader-pager-dir">
                  <ArrowLeft size={14} aria-hidden="true" /> Previous
                </span>
                <span className="reader-pager-title">{prev.title}</span>
              </a>
            ) : (
              <a className="reader-pager-link" href={contentsHref}>
                <span className="reader-pager-dir">
                  <ArrowLeft size={14} aria-hidden="true" /> Contents
                </span>
                <span className="reader-pager-title">{chapter.title}</span>
              </a>
            )}
            {next && (
              <a
                className="reader-pager-link reader-pager-link--next"
                href={sectionHref(next.file)}
              >
                <span className="reader-pager-dir">
                  Next <ArrowRight size={14} aria-hidden="true" />
                </span>
                <span className="reader-pager-title">{next.title}</span>
              </a>
            )}
          </nav>
        </article>
      </div>

      <FixSheet bookId={book.id} chapter={chapter.id} fileText={text} flags={flags} />

      <nav className="reader-bar" aria-label="Section navigation">
        {prev ? (
          <a
            className="btn btn--ghost btn--icon"
            href={sectionHref(prev.file)}
            aria-label={`Previous: ${prev.title}`}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </a>
        ) : (
          <span className="reader-bar-gap" />
        )}
        <a className="reader-bar-contents" href={contentsHref}>
          {index + 1} / {chapter.sections.length} · Contents
        </a>
        {next ? (
          <a
            className="btn btn--ghost btn--icon"
            href={sectionHref(next.file)}
            aria-label={`Next: ${next.title}`}
          >
            <ArrowRight size={18} aria-hidden="true" />
          </a>
        ) : (
          <span className="reader-bar-gap" />
        )}
      </nav>
    </div>
  )
}
