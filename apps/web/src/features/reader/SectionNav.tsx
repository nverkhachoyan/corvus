import type { BookChapterDto } from '@corvus/shared'
import { type RefObject, useEffect, useState } from 'react'
import { chapterLabel } from './book.logic.ts'
import { currentHeading, type SectionHeading } from './reader.logic.ts'

/** How far below the top of the view a heading counts as the one being read, in pixels. */
const READING_LINE = 120

/**
 * The chapter's sections beside the text on a wide screen: where this section sits in the
 * chapter, and under it the section's own headings with the one being read marked.
 */
export function SectionNav({
  chapter,
  current,
  headings,
  scrollRef,
  contentsHref,
  sectionHref,
  onHeading,
}: {
  chapter: BookChapterDto
  current: number
  headings: readonly SectionHeading[]
  scrollRef: RefObject<HTMLDivElement | null>
  contentsHref: string
  sectionHref: (file: string) => string
  onHeading: (slug: string) => void
}) {
  const reading = useReadingHeading(scrollRef, headings)
  const label = chapterLabel(chapter.title)

  return (
    <nav className="section-nav" aria-label="Sections">
      <a className="section-nav-chapter" href={contentsHref}>
        {label.number && <span className="section-nav-eyebrow">Chapter {label.number}</span>}
        <span className="section-nav-chapter-title">{label.title}</span>
      </a>
      <ol className="section-nav-list">
        {chapter.sections.map((s, i) => {
          const here = i === current
          return (
            <li key={s.file} data-current={here ? 'true' : undefined}>
              <a
                className="section-nav-link"
                href={sectionHref(s.file)}
                aria-current={here ? 'page' : undefined}
              >
                <span className="section-nav-num tabular">{i + 1}</span>
                <span>{s.title}</span>
              </a>
              {here && headings.length > 0 && (
                <ul className="section-nav-headings">
                  {headings.map((h, j) => (
                    <li key={`${h.slug}-${h.level}`} data-level={h.level}>
                      <button
                        type="button"
                        aria-current={j === reading ? 'location' : undefined}
                        onClick={() => onHeading(h.slug)}
                      >
                        {h.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** The index of the heading being read in the scroll view, following the scroll. */
function useReadingHeading(
  scrollRef: RefObject<HTMLDivElement | null>,
  headings: readonly SectionHeading[],
): number {
  const [reading, setReading] = useState(-1)

  useEffect(() => {
    const el = scrollRef.current
    if (!el || headings.length === 0) {
      setReading(-1)
      return
    }
    let frame: number | null = null
    const measure = () => {
      frame = null
      const top = el.getBoundingClientRect().top
      const tops = headings.map((h) => {
        const target = el.querySelector<HTMLElement>(
          `.reader-body [data-anchor="${CSS.escape(h.slug)}"]`,
        )
        return target ? target.getBoundingClientRect().top - top : Number.POSITIVE_INFINITY
      })
      // At the very end the last headings may never reach the line; the end is the last.
      const atEnd = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2
      setReading(atEnd ? headings.length - 1 : currentHeading(tops, READING_LINE))
    }
    const onScroll = () => {
      if (frame === null) frame = window.requestAnimationFrame(measure)
    }
    measure()
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [scrollRef, headings])

  return reading
}
