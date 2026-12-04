import type {
  AnnotationDto,
  AsideDto,
  BookChapterDto,
  BookDto,
  BookFixDto,
  BookFlagDto,
  BookSectionDto,
} from '@corvus/shared'
import { ArrowLeft, ArrowRight, Ellipsis, Layers, ListChecks, MessageSquare } from 'lucide-react'
import {
  createElement,
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAnnotations } from '../../api/annotations.ts'
import {
  useAsides,
  useBookFixes,
  useBookFlags,
  useBookProgress,
  useSaveProgress,
} from '../../api/books.ts'
import { useFiles } from '../../api/files.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { sendToChat } from '../../state/draft.ts'
import { useFixStore } from '../../state/flags.ts'
import { switchReadingMode, takePendingPlace } from '../../state/reading.ts'
import { type BookAt, formatRoute, navigate, useNotebookId } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import {
  type AnnotationEdit,
  AnnotationEditor,
  AnnotationList,
  useAnnotationMarks,
} from './Annotations.tsx'
import {
  annotationsByBlock,
  editedAnnotation,
  explorePrompt,
  passageContext,
} from './annotate.logic.ts'
import { BlockActions, type BlockTarget } from './BlockActions.tsx'
import { ChapterIntro, ChapterNote, ChapterToc } from './BookContents.tsx'
import { chapterLabel, sectionSlug } from './book.logic.ts'
import { adjacentSections, chapterAnnotations, chapterBlocks } from './chapter.logic.ts'
import { FixSheet, PageSheet } from './Flags.tsx'
import { firstPdfPage, openFlagCounts } from './flags.logic.ts'
import { ReadingModeToggle } from './ReadingModeToggle.tsx'
import {
  anchorLine,
  currentHeading,
  pagesLabel,
  sectionHeadings,
  topBlockId,
} from './reader.logic.ts'
import { SectionMenu } from './SectionMenu.tsx'
import { READING_LINE, SectionNav } from './SectionNav.tsx'
import { type StudyRows, takePendingAnchor, useBookMarkdown } from './useBookMarkdown.ts'

const SCROLL_SAVE_MS = 250
const EMPTY_FLAGS: readonly BookFlagDto[] = []
const EMPTY_FIXES: readonly BookFixDto[] = []
const EMPTY_MARKS: readonly AnnotationDto[] = []

/** The element of one section on the chapter page. */
const sectionSelector = (file: string) => `[data-section="${CSS.escape(file)}"]`

/**
 * A whole chapter on one page: its title and opening, its contents, then every section in
 * order, each with its own heading and Ask, Quiz and Cards. `slug` scrolls to a section and `at`
 * to a block in it; with neither, the page opens where the chapter was left.
 */
export function BookChapter({
  book,
  chapter,
  slug,
  at,
  onCite,
}: {
  book: BookDto
  chapter: BookChapterDto
  slug: string | null
  at: BookAt | null
  onCite: (ref: string) => void
}) {
  const sections = chapter.sections
  const sectionFiles = useMemo(() => sections.map((s) => s.file), [sections])
  const refs = useMemo(() => sectionFiles.map((f) => `${book.id}:${f}`), [book.id, sectionFiles])
  const files = useFiles(refs)
  const texts = useMemo(() => files.map((f) => f.data?.text), [files])
  const loaded = files.every((f) => !f.isPending)

  const progressQuery = useBookProgress(book.id)
  const progressLoaded = !progressQuery.isPending
  const progress = progressQuery.data?.find((p) => p.chapter === chapter.id)
  const saveProgress = useSaveProgress(book.id)
  const saveRef = useRef(saveProgress.mutate)
  saveRef.current = saveProgress.mutate

  const asides = useAsides(book.id, chapter.id).data
  const flags = useBookFlags(book.id, chapter.id).data ?? EMPTY_FLAGS
  const fixes = useBookFixes(book.id, chapter.id).data ?? EMPTY_FIXES
  const marks = useAnnotations({ source: book.id, chapter: chapter.id }).data ?? EMPTY_MARKS
  const [showNotes, setShowNotes] = useState(false)
  const [pdfPage, setPdfPage] = useState<number | null>(null)
  const noteCount = [...openFlagCounts(flags).values()].reduce((n, c) => n + c, 0)
  const fixCount = fixes.filter((f) => f.file !== null && sectionFiles.includes(f.file)).length
  const firstText = texts[0]

  const blocks = useMemo(
    () => chapterBlocks(sectionFiles.map((file, i) => ({ file, text: texts[i] }))),
    [sectionFiles, texts],
  )
  const byBlock = useMemo(() => chapterAnnotations(marks, sectionFiles), [marks, sectionFiles])
  const headings = useMemo(
    () => texts.map((text) => (text ? sectionHeadings(text).slice(1) : [])),
    [texts],
  )

  // The editor open on one paragraph, with the section file it's in.
  const [editing, setEditing] = useState<{ file: string; edit: AnnotationEdit } | null>(null)
  const study = useMemo(() => {
    const rows = new Map<string, StudyRows>()
    for (const file of sectionFiles) {
      const own = annotationsByBlock(marks, file)
      const edit = editing?.file === file ? editing.edit : null
      const onEdit = (next: AnnotationEdit) => setEditing({ file, edit: next })
      rows.set(file, {
        blocks: new Set([...own.keys(), ...(edit ? [edit.block] : [])]),
        render: (block) =>
          createElement(
            Fragment,
            null,
            own.has(block)
              ? createElement(AnnotationList, { marks: own.get(block) ?? [], onEdit })
              : null,
            edit?.block === block
              ? createElement(AnnotationEditor, {
                  key: `${edit.id ?? ''}|${edit.quote ?? ''}`,
                  bookId: book.id,
                  edit,
                  existing: editedAnnotation(marks, edit),
                  onClose: () => setEditing(null),
                })
              : null,
          ),
      })
    }
    return rows
  }, [sectionFiles, marks, editing, book.id])

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const pageRef = useRef<HTMLElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const tocRef = useRef<HTMLDivElement | null>(null)
  useAnnotationMarks(bodyRef, byBlock)

  /** The section being read: the last whose top has reached the reading line, -1 above all. */
  const readingSection = useCallback((): number => {
    const el = scrollRef.current
    if (!el) return -1
    const top = el.getBoundingClientRect().top
    const tops = [...el.querySelectorAll<HTMLElement>('[data-section]')].map(
      (s) => s.getBoundingClientRect().top - top,
    )
    return currentHeading(tops, READING_LINE)
  }, [])

  /** The first block still showing at the top of the view. */
  const topBlock = useCallback((): string | null => {
    const el = scrollRef.current
    if (!el) return null
    const top = el.getBoundingClientRect().top
    const shown = [...el.querySelectorAll<HTMLElement>('.chapter-body [data-block]')].map((b) => ({
      id: b.dataset.block ?? '',
      bottom: b.getBoundingClientRect().bottom,
    }))
    return topBlockId(shown, top)
  }, [])

  const [current, setCurrent] = useState(-1)

  // Land on a place a mode switch kept, else the cited block or lines, else an anchor a link
  // asked for, else the section asked for, else where the chapter was left. Once per place, and
  // only once every section has loaded, so nothing above moves the page after.
  const landedRef = useRef<string | null>(null)
  const citedRef = useRef<string | null>(null)
  const progressRef = useRef(progress)
  progressRef.current = progress
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || !loaded || !progressLoaded) return
    const place = `${slug ?? ''}|${at ? JSON.stringify(at) : ''}`
    if (landedRef.current === place) return
    landedRef.current = place
    citedRef.current = null
    const land = (): void => {
      const pending = takePendingPlace('chapter', null)
      if (pending === 'top') {
        el.scrollTop = 0
        return
      }
      const block = (id: string) =>
        el.querySelector<HTMLElement>(`.chapter-body [data-block="${CSS.escape(id)}"]`)
      const kept = pending ? block(pending.block) : null
      if (kept) {
        kept.scrollIntoView({ block: 'start' })
        return
      }
      const file = slug ? sections.find((s) => sectionSlug(s.file) === slug)?.file : undefined
      const sectionEl = file ? el.querySelector<HTMLElement>(sectionSelector(file)) : null
      let target: HTMLElement | null = null
      if (at && 'block' in at) {
        target = block(at.block)
      } else if (at && sectionEl) {
        const lined = [...sectionEl.querySelectorAll<HTMLElement>('.reader-body [data-line]')]
        const line = anchorLine(
          lined.map((b) => Number(b.dataset.line)),
          at.lines.start,
        )
        target = lined.find((b) => Number(b.dataset.line) === line) ?? null
      }
      if (target) {
        target.scrollIntoView({ block: 'center' })
        target.classList.add('reader-cited')
        citedRef.current = target.dataset.block
          ? `[data-block="${CSS.escape(target.dataset.block)}"]`
          : `${sectionSelector(file ?? '')} [data-line="${CSS.escape(target.dataset.line ?? '')}"]`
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
      if (sectionEl) {
        sectionEl.scrollIntoView({ block: 'start' })
        return
      }
      const left = progressRef.current?.block ? block(progressRef.current.block) : null
      if (left) left.scrollIntoView({ block: 'start' })
      else el.scrollTop = 0
    }
    land()
    setCurrent(readingSection())
  }, [slug, at, loaded, progressLoaded, sections, readingSection])

  // Asides or marks arriving later can re-render a section and replace the cited node.
  useLayoutEffect(() => {
    const selector = citedRef.current
    if (!selector) return
    const target = scrollRef.current?.querySelector<HTMLElement>(`.chapter-body ${selector}`)
    if (target && !target.classList.contains('reader-cited')) target.classList.add('reader-cited')
  })

  // Follow the section being read, for the outline and the phone bar.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let frame: number | null = null
    const onScroll = () => {
      if (frame !== null) return
      frame = window.requestAnimationFrame(() => {
        frame = null
        setCurrent(readingSection())
      })
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      el.removeEventListener('scroll', onScroll)
      if (frame !== null) window.cancelAnimationFrame(frame)
    }
  }, [readingSection])

  // Reading a section records it, with the block at the top, so section mode and other devices
  // pick up there. Its scroll offset is left alone: this page's offsets aren't a section's.
  const saveTimer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    },
    [],
  )
  const handleScroll = useCallback(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      const section = sections[readingSection()]
      if (!section) return
      saveRef.current({ chapter: chapter.id, body: { file: section.file, block: topBlock() } })
    }, SCROLL_SAVE_MS)
  }, [chapter.id, sections, readingSection, topBlock])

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

  const scrollToSection = useCallback(
    (index: number) => {
      const file = sections[index]?.file
      if (index < 0) tocRef.current?.scrollIntoView({ block: 'start' })
      else if (file) scrollRef.current?.querySelector(sectionSelector(file))?.scrollIntoView()
    },
    [sections],
  )
  const scrollToTop = () => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }

  // An `#anchor` in another section of this chapter is on this page.
  const onLocalAnchor = useCallback((anchor: string): boolean => {
    const target = scrollRef.current?.querySelector<HTMLElement>(
      `.chapter-body [data-anchor="${CSS.escape(anchor)}"]`,
    )
    if (!target) return false
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'auto' : 'smooth' })
    return true
  }, [])

  const passage = (target: BlockTarget) => {
    const file = blocks.files.get(target.block) ?? ''
    return passageContext(
      `${book.id}:${file}#${target.block}`,
      sections.find((s) => s.file === file)?.title ?? '',
      blocks.bookPages.get(target.block),
      target.block,
      target.quote,
    )
  }

  // The fix view needs the reading copy of the section its block is in.
  const fixBlock = useFixStore((s) => s.block)
  const fixFile = fixBlock ? blocks.files.get(fixBlock) : undefined
  const fixText = fixFile ? texts[sectionFiles.indexOf(fixFile)] : undefined

  const switchToSections = () => {
    const section = sections[readingSection()]
    const block = topBlock()
    switchReadingMode('sections', section && block ? { block } : null, section?.file ?? null)
    void navigate(
      {
        view: 'book',
        bookId: book.id,
        chapter: chapter.id,
        section: section ? sectionSlug(section.file) : null,
        at: null,
      },
      { replace: true },
    )
  }

  const label = chapterLabel(chapter.title)
  const { prev, next } = adjacentSections(current, sections.length)
  const reading = sections[current]
  const prevTitle = prev === null ? null : prev < 0 ? 'Contents' : sections[prev]?.title

  return (
    <div className="reader-scroll" ref={scrollRef} onScroll={handleScroll}>
      <div className="reader-layout reader-layout--nav">
        <SectionNav
          chapter={chapter}
          current={current}
          headings={headings[current] ?? []}
          headingRoot={reading ? sectionSelector(reading.file) : '.chapter-body'}
          scrollRef={scrollRef}
          contentsHref={contentsHref}
          sectionHref={sectionHref}
          onHeading={(headingSlug) =>
            scrollRef.current
              ?.querySelector<HTMLElement>(
                `${reading ? sectionSelector(reading.file) : ''} [data-anchor="${CSS.escape(headingSlug)}"]`,
              )
              ?.scrollIntoView({ block: 'start' })
          }
          onSection={scrollToSection}
          onContents={scrollToTop}
        />
        <article className="reader-page book-page-layout" ref={pageRef}>
          <header className="reader-head">
            <p className="reader-kicker">
              {book.title}
              {chapter.pages ? ` · ${pagesLabel(chapter.pages)}` : ''}
            </p>
            <h1 className="reader-title">
              {label.number && <span className="book-chapter-num">Chapter {label.number}</span>}
              {label.title}
            </h1>
          </header>

          <div className="reader-contents-actions">
            <ReadingModeToggle
              onSwitch={(mode) => {
                if (mode === 'sections') switchToSections()
              }}
            />
            <SectionMenu
              noteCount={noteCount}
              fixCount={fixCount}
              showNotes={showNotes}
              onToggleNotes={() => setShowNotes((shown) => !shown)}
              pdfPage={firstText === undefined ? null : firstPdfPage(firstText)}
              onPdf={setPdfPage}
            />
          </div>

          <ChapterIntro book={book} chapter={chapter} onCite={onCite} />

          <div className="chapter-toc" ref={tocRef}>
            <ChapterToc
              book={book}
              chapter={chapter}
              flags={flags}
              current={reading?.file ?? null}
              sectionHref={sectionHref}
              onSection={scrollToSection}
            />
          </div>

          <div className="book-body chapter-body" ref={bodyRef}>
            {sections.map((section, i) => (
              <ChapterSection
                key={section.file}
                book={book}
                chapter={chapter}
                section={section}
                index={i}
                text={texts[i]}
                error={files[i]?.error ?? null}
                asides={asides}
                flags={flags}
                fixes={fixes}
                showNotes={showNotes}
                study={study.get(section.file)}
                onCite={onCite}
                onLocalAnchor={onLocalAnchor}
              />
            ))}
          </div>

          {loaded && (
            <BlockActions
              bodyRef={bodyRef}
              pageRef={pageRef}
              pdfPage={(block) => blocks.pdfPages.get(block)}
              bookPage={(block) => blocks.bookPages.get(block)}
              onAsk={(target) => sendToChat('', { send: false, context: [passage(target)] })}
              onTag={(target) => {
                const file = blocks.files.get(target.block)
                if (file) setEditing({ file, edit: { ...target, id: null } })
              }}
              onExplore={(target) =>
                sendToChat(explorePrompt(target.quote), { send: true, context: [passage(target)] })
              }
              onPdf={setPdfPage}
            />
          )}

          <PageSheet bookId={book.id} page={pdfPage} onClose={() => setPdfPage(null)} />

          <ChapterNote book={book} chapter={chapter} flags={flags} />
        </article>
      </div>

      <FixSheet bookId={book.id} chapter={chapter.id} fileText={fixText} flags={flags} />

      <nav className="reader-bar" aria-label="Section navigation">
        {prev !== null ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Previous: ${prevTitle ?? ''}`}
            onClick={() => scrollToSection(prev)}
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </Button>
        ) : (
          <span className="reader-bar-gap" />
        )}
        <button type="button" className="reader-bar-contents" onClick={() => scrollToSection(-1)}>
          {current >= 0 ? `${current + 1} / ${sections.length} · ` : ''}Contents
        </button>
        {next !== null ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Next: ${sections[next]?.title ?? ''}`}
            onClick={() => scrollToSection(next)}
          >
            <ArrowRight size={18} aria-hidden="true" />
          </Button>
        ) : (
          <span className="reader-bar-gap" />
        )}
      </nav>
    </div>
  )
}

/** One section on the chapter page: its title, with Ask, Quiz and Cards behind `⋯`, and its text. */
function ChapterSection({
  book,
  chapter,
  section,
  index,
  text,
  error,
  asides,
  flags,
  fixes,
  showNotes,
  study,
  onCite,
  onLocalAnchor,
}: {
  book: BookDto
  chapter: BookChapterDto
  section: BookSectionDto
  index: number
  text: string | undefined
  error: Error | null
  asides: readonly AsideDto[] | undefined
  flags: readonly BookFlagDto[]
  fixes: readonly BookFixDto[]
  showNotes: boolean
  study: StudyRows | undefined
  onCite: (ref: string) => void
  onLocalAnchor: (anchor: string) => boolean
}) {
  const ref = `${book.id}:${section.file}`
  const markdown = useBookMarkdown(
    book,
    chapter,
    section.file,
    section.block,
    onCite,
    asides,
    flags,
    showNotes,
    study,
    fixes,
    onLocalAnchor,
  )
  const openGenerate = useDialogsStore((s) => s.openGenerate)
  const titleId = `chapter-section-${index + 1}`

  return (
    <section className="chapter-section" data-section={section.file} aria-labelledby={titleId}>
      <header className="chapter-section-head">
        <h2 className="chapter-section-title" id={titleId}>
          {section.title}
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="chapter-section-more"
                aria-label={`Actions on ${section.title}`}
              />
            }
          >
            <Ellipsis size={16} aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="end" sideOffset={4} className="min-w-44">
            <DropdownMenuItem
              onClick={() =>
                sendToChat('', {
                  send: false,
                  context: [{ ref, label: section.title, quote: null }],
                })
              }
            >
              <MessageSquare size={14} aria-hidden="true" />
              <span>Ask about this section</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => openGenerate('quiz', ref)}>
              <ListChecks size={14} aria-hidden="true" />
              <span>Quiz on this section</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => openGenerate('flashcards', ref)}>
              <Layers size={14} aria-hidden="true" />
              <span>Cards from this section</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="reader-body">
        {text === undefined && !error && <StateLine className="reader-state">Loading…</StateLine>}
        {error && (
          <StateLine className="reader-state" error>
            {queryErrorMessage(error, 'Could not load this section')}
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
    </section>
  )
}
