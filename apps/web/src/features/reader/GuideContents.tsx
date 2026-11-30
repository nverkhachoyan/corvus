import type { GuideDto } from '@corvus/shared'
import { BookOpen, Check } from 'lucide-react'
import { useMemo } from 'react'
import { formatRoute, useNotebookId } from '../../state/route.ts'
import { loadProgress } from './progress.ts'
import { pagesLabel } from './reader.logic.ts'

/** A guide's cover: what it covers, where you left off, and its sections in reading order. */
export function GuideContents({
  guide,
  onOpenBook,
}: {
  guide: GuideDto
  onOpenBook: (ref: string) => void
}) {
  const notebookId = useNotebookId()
  const sectionHref = (guideId: string, file: string) =>
    formatRoute({ view: 'read', guideId, file, lines: null }, notebookId)
  const progress = useMemo(() => loadProgress(guide.id), [guide.id])
  const resume = guide.sections.find((s) => s.file === progress.lastFile) ?? null
  const first = guide.sections[0]
  const opened = new Set(progress.opened)
  const site = guide.origin?.site ?? null

  return (
    <div className="reader-scroll">
      <div className="reader-layout">
        <article className="reader-page reader-contents">
          <p className="reader-kicker">
            Guide{guide.book?.pages ? ` · book ${pagesLabel(guide.book.pages)}` : ''}
          </p>
          <h1 className="reader-title">{guide.title}</h1>
          {guide.summary && <p className="reader-lead">{guide.summary}</p>}

          <div className="reader-contents-actions">
            {(resume ?? first) && (
              <a
                className="btn btn--primary reader-start"
                href={sectionHref(guide.id, (resume ?? first)?.file ?? '')}
              >
                {resume ? `Continue: ${resume.title}` : 'Start reading'}
              </a>
            )}
            {guide.book && (
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => guide.book && onOpenBook(guide.book.ref)}
              >
                <BookOpen size={15} aria-hidden="true" />
                <span>The book's chapter</span>
              </button>
            )}
          </div>

          <ol className="reader-toc">
            {guide.sections.map((section, i) => (
              <li key={section.file}>
                <a
                  className="reader-toc-row"
                  href={sectionHref(guide.id, section.file)}
                  aria-current={section.file === resume?.file ? 'true' : undefined}
                >
                  <span className="reader-toc-num tabular">{i + 1}</span>
                  <span className="reader-toc-text">
                    <span className="reader-toc-title">{section.title}</span>
                    <span className="reader-toc-meta">
                      {section.pages ? pagesLabel(section.pages) : null}
                      {section.status === 'reviewed' ? ' · reviewed' : ' · draft'}
                    </span>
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
            A rewrite of the book for study, kept by Corvus. It cites the book page by page; when
            the two disagree, the book wins.
            {site && (
              <>
                {' '}
                Its interactive explorers run on{' '}
                <a href={site} target="_blank" rel="noreferrer">
                  {new URL(site).host}
                </a>
                .
              </>
            )}
          </p>
        </article>
      </div>
    </div>
  )
}
