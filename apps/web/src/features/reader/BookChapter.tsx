import type { PassageCardDto } from '@corvus/shared/artifacts'
import type {
  AnnotationDto,
  AsideDto,
  BookChapterDto,
  BookDto,
  BookFixDto,
  BookFlagDto,
  BookSectionDto,
  SectionRecallDto,
  SectionWarmupDto,
} from '@corvus/shared/books'
import { ArrowLeft, ArrowRight, Brain } from 'lucide-react'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from '@/components/ui/button'
import { useAnnotations } from '../../api/annotations.ts'
import {
  useAsides,
  useBookFixes,
  useBookFlags,
  useBookProgress,
  useBookRecalls,
  useBookTerms,
  useBookWarmups,
  usePassageCards,
  useSaveProgress,
} from '../../api/books.ts'
import { useFiles } from '../../api/files.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { sendToChat } from '../../state/draft.ts'
import { useFixStore } from '../../state/flags.ts'
import { switchReadingMode, takePendingPlace, takeRecallRequest } from '../../state/reading.ts'
import { type BookAt, formatRoute, navigate, useNotebookId } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { useAnnotationMarks } from './Annotations.tsx'
import { cardPrompt, explorePrompt, passageContext } from './annotate.logic.ts'
import { BlockActions, type BlockTarget } from './BlockActions.tsx'
import { ChapterIntro, ChapterNote, ChapterToc } from './BookContents.tsx'
import { chapterLabel, sectionSlug } from './book.logic.ts'
import { adjacentSections, chapterAnnotations, chapterBlocks } from './chapter.logic.ts'
import { FixSheet, PageSheet } from './Flags.tsx'
import { openFlagCounts } from './flags.logic.ts'
import { TermMarks } from './KeyTerms.tsx'
import { ReadingModeToggle } from './ReadingModeToggle.tsx'
import { ReadingPlan } from './ReadingPlan.tsx'
import { ChapterRecallInvite, RecallInvite, RecallPanel } from './Recall.tsx'
import {
  anchorLine,
  currentHeading,
  pagesLabel,
  sectionHeadings,
  topBlockId,
} from './reader.logic.ts'
import {
  chapterRecallPrompt,
  chapterRecallSentence,
  lastRecallSentence,
  type RecallStatus,
  recallPrompt,
  recallStatus,
  recallTerms,
} from './recall.logic.ts'
import { SectionMenu } from './SectionMenu.tsx'
import { READING_LINE, SectionNav } from './SectionNav.tsx'
import { type StudyRows, takePendingAnchor, useBookMarkdown } from './useBookMarkdown.ts'
import { useStudyRows } from './useStudyRows.ts'
import { useFirstLook, WarmupCheck, WarmupInvite, WarmupQuestions } from './Warmup.tsx'
import {
  CHAPTER_WARMUP_PROMPT,
  chapterWarmupReviewPrompt,
  offerChapterWarmup,
} from './warmup.logic.ts'

const SCROLL_SAVE_MS = 250
const EMPTY_FLAGS: readonly BookFlagDto[] = []
const EMPTY_FIXES: readonly BookFixDto[] = []
const EMPTY_MARKS: readonly AnnotationDto[] = []
const EMPTY_RECALLS: readonly SectionRecallDto[] = []
const EMPTY_WARMUPS: readonly SectionWarmupDto[] = []
const EMPTY_CARDS: readonly PassageCardDto[] = []

/** An open Recall: one section's (file), or the whole chapter's (file null). */
type Recall = { chapter: string; file: string | null; textShown: boolean; peeked: boolean }

const sectionSelector = (file: string) => `[data-section="${CSS.escape(file)}"]`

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
  const pageFiles = useMemo(() => [chapter.front, ...sectionFiles], [chapter.front, sectionFiles])
  const refs = useMemo(() => pageFiles.map((f) => `${book.id}:${f}`), [book.id, pageFiles])
  const files = useFiles(refs)
  const pageTexts = useMemo(() => files.map((f) => f.data?.text), [files])
  const texts = useMemo(() => pageTexts.slice(1), [pageTexts])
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
  const allRecalls = useBookRecalls(book.id).data ?? EMPTY_RECALLS
  const recalls = useMemo(
    () => new Map(allRecalls.filter((r) => r.chapter === chapter.id).map((r) => [r.file, r])),
    [allRecalls, chapter.id],
  )
  const terms = useBookTerms(book.id).data
  const allWarmups = useBookWarmups(book.id).data ?? EMPTY_WARMUPS
  const warmups = useMemo(
    () => new Map(allWarmups.filter((w) => w.chapter === chapter.id).map((w) => [w.file, w])),
    [allWarmups, chapter.id],
  )
  const chapterOpenedBefore = useFirstLook(
    `${book.id}:${chapter.id}`,
    progressLoaded ? (progress?.opened.length ?? 0) > 0 : null,
  )
  const [warmupAsked, setWarmupAsked] = useState<string | null>(null)
  const [recall, setRecall] = useState<Recall | null>(null)
  const recalling = recall?.chapter === chapter.id ? recall : null
  const chapterHidden = recalling !== null && recalling.file === null && !recalling.textShown
  const chapterHiddenRef = useRef(false)
  chapterHiddenRef.current = chapterHidden
  const noteCount = [...openFlagCounts(flags).values()].reduce((n, c) => n + c, 0)
  const fixCount = fixes.filter((f) => f.file !== null && pageFiles.includes(f.file)).length

  const blocks = useMemo(
    () => chapterBlocks(pageFiles.map((file, i) => ({ file, text: pageTexts[i] }))),
    [pageFiles, pageTexts],
  )
  const byBlock = useMemo(() => chapterAnnotations(marks, pageFiles), [marks, pageFiles])
  const headings = useMemo(
    () => texts.map((text) => (text ? sectionHeadings(text).slice(1) : [])),
    [texts],
  )

  const passageCards = usePassageCards(book.id).data ?? EMPTY_CARDS
  const { study, edit } = useStudyRows(book.id, marks, pageFiles, passageCards, onCite)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const pageRef = useRef<HTMLElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const tocRef = useRef<HTMLDivElement | null>(null)
  useAnnotationMarks(bodyRef, byBlock)

  const readingSection = useCallback((): number => {
    const el = scrollRef.current
    if (!el) return -1
    const top = el.getBoundingClientRect().top
    const tops = [...el.querySelectorAll<HTMLElement>('[data-section]')].map(
      (s) => s.getBoundingClientRect().top - top,
    )
    return currentHeading(tops, READING_LINE)
  }, [])

  const topBlock = useCallback((): string | null => {
    const el = scrollRef.current
    if (!el) return null
    const top = el.getBoundingClientRect().top
    const shown = [...el.querySelectorAll<HTMLElement>('.chapter-text [data-block]')].map((b) => ({
      id: b.dataset.block ?? '',
      bottom: b.getBoundingClientRect().bottom,
    }))
    return topBlockId(shown, top)
  }, [])

  const [current, setCurrent] = useState(-1)

  // Wait for every section to load so earlier sections can't shift scroll position after landing.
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
        el.querySelector<HTMLElement>(`.chapter-text [data-block="${CSS.escape(id)}"]`)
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
    const target = scrollRef.current?.querySelector<HTMLElement>(`.chapter-text ${selector}`)
    if (target && !target.classList.contains('reader-cited')) target.classList.add('reader-cited')
  })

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

  // Omit scrollY here: whole-chapter offsets don't apply to single-section mode.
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
      if (chapterHiddenRef.current) return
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

  const onLocalAnchor = useCallback((anchor: string): boolean => {
    const target = scrollRef.current?.querySelector<HTMLElement>(
      `.chapter-text [data-anchor="${CSS.escape(anchor)}"]`,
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
      file === chapter.front
        ? chapterLabel(chapter.title).title
        : (sections.find((s) => s.file === file)?.title ?? ''),
      blocks.bookPages.get(target.block),
      target.block,
      target.quote,
    )
  }

  const fixBlock = useFixStore((s) => s.block)
  const fixFile = fixBlock ? blocks.files.get(fixBlock) : undefined
  const fixText = fixFile ? pageTexts[pageFiles.indexOf(fixFile)] : undefined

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

  const openRecall = (file: string | null) =>
    setRecall({ chapter: chapter.id, file, textShown: false, peeked: false })
  const toggleRecallText = () =>
    setRecall((r) => r && { ...r, textShown: !r.textShown, peeked: r.peeked || !r.textShown })

  useEffect(() => {
    const file = sections.find((s) => takeRecallRequest(book.id, s.file))?.file
    if (file) setRecall({ chapter: chapter.id, file, textShown: false, peeked: false })
  }, [book.id, chapter.id, sections])

  // Bring the opened Recall into view; the panel's focus alone can leave its section's title off screen.
  const recallTarget = recalling ? (recalling.file ?? '') : null
  useEffect(() => {
    const el = scrollRef.current
    if (recallTarget === null || !el) return
    if (recallTarget === '') el.scrollTop = 0
    else el.querySelector(sectionSelector(recallTarget))?.scrollIntoView({ block: 'start' })
  }, [recallTarget])

  const sectionChips = (list: readonly BookSectionDto[]) =>
    list.map((s) => ({
      ref: `${book.id}:${s.file}`,
      label: s.title,
      quote: null,
      kind: 'section' as const,
    }))

  const sendRecall = (prompt: string, list: readonly BookSectionDto[]) => {
    setRecall(null)
    sendToChat(prompt, { send: true, context: sectionChips(list) })
  }

  const warmUpChapter = () => {
    setWarmupAsked(chapter.id)
    sendToChat(CHAPTER_WARMUP_PROMPT, { send: true, context: sectionChips(sections) })
  }

  const warmedUp = sections.filter((s) => warmups.has(s.file))
  const checkWarmups = () =>
    sendToChat(
      chapterWarmupReviewPrompt(
        warmedUp.map((s) => ({ title: s.title, questions: warmups.get(s.file)?.questions ?? [] })),
      ),
      { send: true, context: sectionChips(warmedUp) },
    )

  const sectionRecallPanel = (section: BookSectionDto) => {
    if (recalling?.file !== section.file) return null
    const last = recalls.get(section.file)
    const ref = `${book.id}:${section.file}`
    return (
      <RecallPanel
        key={section.file}
        recallRef={ref}
        title={section.title}
        note={last ? lastRecallSentence(last) : null}
        textShown={recalling.textShown}
        peeked={recalling.peeked}
        buildPrompt={(text, peeked) =>
          recallPrompt(text, peeked, last?.gaps ?? null, recallTerms(terms, [section.file]))
        }
        onToggleText={toggleRecallText}
        onClose={() => setRecall(null)}
        onSend={(prompt) => sendRecall(prompt, [section])}
      />
    )
  }

  const statusOf = (file: string) => {
    const last = recalls.get(file)
    return last ? recallStatus(last) : null
  }

  const chapterRecallGaps = sections.flatMap((s) => {
    const gaps = recalls.get(s.file)?.gaps
    return gaps ? [{ title: s.title, gaps }] : []
  })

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
            <Button
              type="button"
              variant="ghost"
              aria-pressed={recalling?.file === null}
              onClick={() => (recalling?.file === null ? setRecall(null) : openRecall(null))}
            >
              <Brain size={15} aria-hidden="true" />
              <span>Recall the chapter</span>
            </Button>
            <SectionMenu
              noteCount={noteCount}
              fixCount={fixCount}
              showNotes={showNotes}
              onToggleNotes={() => setShowNotes((shown) => !shown)}
              onWarmup={warmUpChapter}
            />
          </div>

          {recalling?.file !== null && <ReadingPlan bookId={book.id} />}

          {loaded &&
            recalling === null &&
            (warmupAsked === chapter.id
              ? warmups.size === 0
              : offerChapterWarmup(chapterOpenedBefore, warmups.size)) && (
              <WarmupInvite
                scope="chapter"
                asked={warmupAsked === chapter.id}
                onStart={warmUpChapter}
              />
            )}

          {recalling?.file === null && (
            <RecallPanel
              key={chapter.id}
              scope="chapter"
              recallRef={`${book.id}:${chapter.id}`}
              title={label.title}
              note={chapterRecallSentence(sections.length, [...recalls.values()])}
              textShown={recalling.textShown}
              peeked={recalling.peeked}
              buildPrompt={(text, peeked) =>
                chapterRecallPrompt(
                  text,
                  peeked,
                  chapterRecallGaps,
                  recallTerms(
                    terms,
                    sections.map((s) => s.file),
                  ),
                )
              }
              onToggleText={toggleRecallText}
              onClose={() => setRecall(null)}
              onSend={(prompt) => sendRecall(prompt, sections)}
            />
          )}

          <div className="chapter-text" ref={bodyRef} hidden={chapterHidden}>
            <ChapterIntro
              book={book}
              chapter={chapter}
              onCite={onCite}
              flags={flags}
              fixes={fixes}
              showNotes={showNotes}
              study={study.get(chapter.front)}
            />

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

            <div className="book-body chapter-body">
              {sections.map((section, i) => (
                <ChapterSection
                  key={section.file}
                  book={book}
                  chapter={chapter}
                  section={section}
                  index={i}
                  text={texts[i]}
                  error={files[i + 1]?.error ?? null}
                  asides={asides}
                  flags={flags}
                  fixes={fixes}
                  showNotes={showNotes}
                  study={study.get(section.file)}
                  warmup={warmups.get(section.file)}
                  recallPanel={sectionRecallPanel(section)}
                  recallStatus={statusOf(section.file)}
                  textHidden={recalling?.file === section.file && !recalling.textShown}
                  onRecall={() =>
                    recalling?.file === section.file ? setRecall(null) : openRecall(section.file)
                  }
                  onCite={onCite}
                  onLocalAnchor={onLocalAnchor}
                />
              ))}
            </div>

            {loaded && recalling === null && warmedUp.length > 0 && (
              <WarmupCheck scope="chapter" onCheck={checkWarmups} />
            )}
            {loaded && recalling === null && (
              <ChapterRecallInvite onOpen={() => openRecall(null)} />
            )}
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
                if (file) edit(file, { ...target, id: null })
              }}
              onExplore={(target) =>
                sendToChat(explorePrompt(target.quote), { send: true, context: [passage(target)] })
              }
              onCard={(target) =>
                sendToChat(cardPrompt(target.quote), { send: true, context: [passage(target)] })
              }
              onPdf={setPdfPage}
            />
          )}

          {loaded && (
            <TermMarks bookId={book.id} bodyRef={bodyRef} pageRef={pageRef} onCite={onCite} />
          )}

          <PageSheet
            bookId={book.id}
            page={pdfPage}
            fromPdf={book.fromPdf}
            onClose={() => setPdfPage(null)}
          />

          <ChapterNote book={book} chapter={chapter} flags={flags} />
        </article>
      </div>

      <FixSheet
        bookId={book.id}
        chapter={chapter.id}
        fileText={fixText}
        flags={flags}
        fromPdf={book.fromPdf}
      />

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
  warmup,
  recallPanel,
  recallStatus: status,
  textHidden,
  onRecall,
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
  warmup: SectionWarmupDto | undefined
  recallPanel: ReactNode
  recallStatus: RecallStatus | null
  textHidden: boolean
  onRecall: () => void
  onCite: (ref: string) => void
  onLocalAnchor: (anchor: string) => boolean
}) {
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
  const titleId = `chapter-section-${index + 1}`

  return (
    <section className="chapter-section" data-section={section.file} aria-labelledby={titleId}>
      <div className="chapter-section-head">
        <h2 className="chapter-section-title" id={titleId}>
          {section.title}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="chapter-section-recall"
          aria-label={`Recall ${section.title}`}
          aria-pressed={recallPanel !== null}
          data-due={status?.due ? 'true' : undefined}
          onClick={onRecall}
        >
          <Brain size={14} aria-hidden="true" />
          <span>{status?.due ? 'Recall due' : 'Recall'}</span>
        </Button>
      </div>
      {recallPanel}
      {text !== undefined && recallPanel === null && warmup && <WarmupQuestions warmup={warmup} />}
      <div className="reader-body" hidden={textHidden}>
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
      {text !== undefined && recallPanel === null && (
        <RecallInvite status={status} onOpen={onRecall} />
      )}
    </section>
  )
}
