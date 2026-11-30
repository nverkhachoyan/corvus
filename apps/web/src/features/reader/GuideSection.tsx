import type { GuideDto } from '@corvus/shared'
import { ArrowLeft, ArrowRight, BookOpen, Layers, ListChecks, MessageSquare } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useFile } from '../../api/files.ts'
import { queryErrorMessage, useStatus } from '../../api/status.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { sendToChat } from '../../state/draft.ts'
import { formatRoute, type LineSpan, navigate, useNotebookId } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { resolveRelativeLink } from '../files/FileBody.tsx'
import { loadProgress, saveProgress } from './progress.ts'
import {
  anchorLine,
  guideTarget,
  pagesLabel,
  sectionHeadings,
  withScroll,
  withVisit,
} from './reader.logic.ts'

const SCROLL_SAVE_MS = 250

/** One section of a guide, set for reading, with the way back to its contents and on. */
export function GuideSection({
  guide,
  file,
  lines,
  onCite,
}: {
  guide: GuideDto
  file: string
  lines: LineSpan | null
  onCite: (ref: string) => void
}) {
  const index = guide.sections.findIndex((s) => s.file === file)
  const section = guide.sections[index]
  const prev = index > 0 ? guide.sections[index - 1] : undefined
  const next = guide.sections[index + 1]
  const ref = `${guide.id}:${file}`
  const fileQuery = useFile(section ? ref : null)
  const text = fileQuery.data?.text

  const statusQuery = useStatus()
  const sources = statusQuery.data?.sources
  const sourceIds = useMemo(
    () => [...new Set([guide.id, ...(sources ?? []).map((s) => s.id)])],
    [guide.id, sources],
  )
  const guideIds = useMemo(
    () => new Set((sources ?? []).filter((s) => s.kind === 'guide').map((s) => s.id)),
    [sources],
  )
  const openGenerate = useDialogsStore((s) => s.openGenerate)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const saveTimer = useRef<number | null>(null)
  const headings = useMemo(() => (text ? sectionHeadings(text) : []), [text])

  useEffect(() => {
    if (section) saveProgress(guide.id, (p) => withVisit(p, file))
  }, [guide.id, file, section])

  // Land on the cited lines, else where this section was left, else its top.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || text === undefined) return
    if (lines) {
      const blocks = [...el.querySelectorAll<HTMLElement>('.reader-body [data-line]')]
      const line = anchorLine(
        blocks.map((b) => Number(b.dataset.line)),
        lines.start,
      )
      const target = blocks.find((b) => Number(b.dataset.line) === line)
      if (target) {
        target.scrollIntoView({ block: 'center' })
        target.classList.add('reader-cited')
        return
      }
    }
    el.scrollTop = loadProgress(guide.id).scroll[file] ?? 0
  }, [guide.id, file, text, lines])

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
      saveProgress(guide.id, (p) => withScroll(p, file, y))
    }, SCROLL_SAVE_MS)
  }, [guide.id, file])

  const handleSelectRef = useCallback(
    (cited: string) => {
      const target = guideTarget(cited, guideIds)
      if (target) navigate({ view: 'read', ...target })
      else onCite(cited)
    },
    [guideIds, onCite],
  )
  const resolveLinkRef = useCallback(
    (href: string) => resolveRelativeLink(guide.id, file, href),
    [guide.id, file],
  )

  const notebookId = useNotebookId()
  const contentsHref = formatRoute(
    { view: 'read', guideId: guide.id, file: null, lines: null },
    notebookId,
  )
  const sectionHref = (f: string) =>
    formatRoute({ view: 'read', guideId: guide.id, file: f, lines: null }, notebookId)

  function scrollToHeading(slug: string): void {
    scrollRef.current
      ?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(slug)}"]`)
      ?.scrollIntoView({ block: 'start' })
  }

  if (!section) {
    return (
      <div className="reader-scroll">
        <div className="reader-layout">
          <article className="reader-page">
            <StateLine className="reader-state" error>
              This guide has no section {file}.
            </StateLine>
            <a href={contentsHref}>Back to the contents</a>
          </article>
        </div>
      </div>
    )
  }

  return (
    <div className="reader-scroll" ref={scrollRef} onScroll={handleScroll}>
      <div className="reader-layout">
        <article className="reader-page">
          <header className="reader-head">
            <a className="reader-kicker reader-kicker-link" href={contentsHref}>
              {guide.title}
            </a>
            <p className="reader-kicker">
              Section {index + 1} of {guide.sections.length}
              {section.pages ? ` · book ${pagesLabel(section.pages)}` : ''}
            </p>
            <h1 className="reader-title">{section.title}</h1>
            {section.description && <p className="reader-lead">{section.description}</p>}
          </header>

          {section.objectives.length > 0 && (
            <section className="reader-goals" aria-labelledby="reader-goals-title">
              <h2 className="reader-goals-title" id="reader-goals-title">
                You will be able to
              </h2>
              <ul>
                {section.objectives.map((objective) => (
                  <li key={objective}>{objective}</li>
                ))}
              </ul>
            </section>
          )}

          <div className="reader-actions">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => sendToChat(`About the guide section \`${ref}\`: `, { send: false })}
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
          </div>

          <div className="reader-body">
            {fileQuery.isPending && <StateLine className="reader-state">Loading…</StateLine>}
            {fileQuery.error && (
              <StateLine className="reader-state" error>
                {queryErrorMessage(fileQuery.error, 'Could not load this section')}
              </StateLine>
            )}
            {text !== undefined && (
              <Markdown
                content={text}
                sourceIds={sourceIds}
                activeRef={null}
                onSelectRef={handleSelectRef}
                resolveLinkRef={resolveLinkRef}
                guideBlocks
              />
            )}
          </div>

          {(section.sources.length > 0 || guide.book) && (
            <section className="reader-sources" aria-labelledby="reader-sources-title">
              <h2 id="reader-sources-title">Sources</h2>
              {guide.book && (
                <p>
                  The book
                  {section.pages ? `, ${pagesLabel(section.pages)}` : ''}.{' '}
                  <button
                    type="button"
                    className="reader-inline-button"
                    onClick={() => guide.book && onCite(guide.book.ref)}
                  >
                    <BookOpen size={13} aria-hidden="true" />
                    Open the chapter
                  </button>
                </p>
              )}
              {section.sources.length > 0 && (
                <ul>
                  {section.sources.map((source) => (
                    <li key={source.id}>
                      <a href={source.url} target="_blank" rel="noreferrer">
                        {source.title}
                      </a>
                      {source.by ? `, ${source.by}` : ''}
                      {source.usedFor && (
                        <span className="reader-source-use"> {source.usedFor}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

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
                <span className="reader-pager-title">{guide.title}</span>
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

        {headings.length > 0 && (
          <aside className="reader-outline" aria-label="On this page">
            <p className="reader-outline-title">On this page</p>
            <ul>
              {headings.map((h) => (
                <li key={`${h.slug}-${h.level}`} data-level={h.level}>
                  <button type="button" onClick={() => scrollToHeading(h.slug)}>
                    {h.text}
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        )}
      </div>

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
          {index + 1} / {guide.sections.length} · Contents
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
