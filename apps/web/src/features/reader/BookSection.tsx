import type { PassageCardDto } from '@corvus/shared/artifacts'
import type {
  AnnotationDto,
  BookChapterDto,
  BookDto,
  BookFixDto,
  BookFlagDto,
} from '@corvus/shared/books'
import { ArrowLeft, ArrowRight, Brain, Layers, ListChecks, MessageSquare } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button, buttonVariants } from '@/components/ui/button'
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
import { useFile, useFiles } from '../../api/files.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { useDialogsStore } from '../../state/dialogs.ts'
import { sendToChat } from '../../state/draft.ts'
import { useNoteDraftPlaces } from '../../state/noteDrafts.ts'
import { switchReadingMode, takePendingPlace, takeRecallRequest } from '../../state/reading.ts'
import { type BookAt, formatRoute, useNotebookId } from '../../state/route.ts'
import { Markdown } from '../../ui/Markdown.tsx'
import { StateLine } from '../../ui/StateLine.tsx'
import { type AnnotationEdit, useAnnotationMarks } from './Annotations.tsx'
import {
  annotationsByBlock,
  cardPrompt,
  editedAnnotation,
  explorePrompt,
  noteDraftKey,
  passageContext,
} from './annotate.logic.ts'
import { BlockActions, type BlockTarget } from './BlockActions.tsx'
import { chapterLabel, chapterName, sectionSlug } from './book.logic.ts'
import { chapterBlocks } from './chapter.logic.ts'
import { FixSheet, PageSheet } from './Flags.tsx'
import { openFlagCounts } from './flags.logic.ts'
import { TermMarks } from './KeyTerms.tsx'
import { RecallInvite, RecallPanel } from './Recall.tsx'
import { anchorLine, pagesLabel, sectionHeadings, topBlockId } from './reader.logic.ts'
import { lastRecallSentence, recallPrompt, recallStatus, recallTerms } from './recall.logic.ts'
import { SectionMenu } from './SectionMenu.tsx'
import { SectionNav } from './SectionNav.tsx'
import { type StudyRows, takePendingAnchor, useBookMarkdown } from './useBookMarkdown.ts'
import { fileStudyRows } from './useStudyRows.ts'
import { useFirstLook, WarmupCheck, WarmupInvite, WarmupQuestions } from './Warmup.tsx'
import { offerWarmup, WARMUP_PROMPT, warmupReviewPrompt } from './warmup.logic.ts'

const SCROLL_SAVE_MS = 250
const EMPTY_FLAGS: readonly BookFlagDto[] = []
const EMPTY_FIXES: readonly BookFixDto[] = []
const EMPTY_MARKS: readonly AnnotationDto[] = []
const EMPTY_CARDS: readonly PassageCardDto[] = []

type Recall = { file: string; textShown: boolean; peeked: boolean }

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
  const chapterIndex = book.chapters.findIndex((c) => c.id === chapter.id)
  const nextChapter = chapterIndex >= 0 ? book.chapters[chapterIndex + 1] : undefined
  const file = section?.file ?? ''
  const ref = `${book.id}:${file}`
  const fileQuery = useFile(section ? ref : null)
  const text = fileQuery.data?.text
  const progressQuery = useBookProgress(book.id)
  const progressLoaded = !progressQuery.isPending
  const savedScroll = progressQuery.data?.find((p) => p.chapter === chapter.id)?.scroll[file]
  const saveProgress = useSaveProgress(book.id)
  const saveRef = useRef(saveProgress.mutate)
  saveRef.current = saveProgress.mutate
  const asides = useAsides(book.id, chapter.id).data
  const flags = useBookFlags(book.id, chapter.id).data ?? EMPTY_FLAGS
  const [showNotes, setShowNotes] = useState(false)
  const [pdfPage, setPdfPage] = useState<number | null>(null)
  const lastRecall = useBookRecalls(book.id).data?.find((r) => r.file === file)
  const terms = useBookTerms(book.id).data
  const [recall, setRecall] = useState<Recall | null>(null)
  const recalling = recall?.file === file ? recall : null
  const recallingRef = useRef(false)
  recallingRef.current = recalling !== null
  const warmup = useBookWarmups(book.id).data?.find((w) => w.file === file)
  const opened = progressQuery.data?.find((p) => p.chapter === chapter.id)?.opened
  const openedBefore = useFirstLook(ref, progressLoaded ? (opened?.includes(file) ?? false) : null)
  const [warmupAsked, setWarmupAsked] = useState<string | null>(null)
  const noteCount = openFlagCounts(flags).get(file) ?? 0
  const fixes = useBookFixes(book.id, chapter.id).data ?? EMPTY_FIXES
  const fixCount = fixes.filter((f) => f.file === file).length
  const marks = useAnnotations({ source: book.id, chapter: chapter.id }).data ?? EMPTY_MARKS
  const byBlock = useMemo(() => annotationsByBlock(marks, file), [marks, file])
  const passageCards = usePassageCards(book.id).data
  const [editing, setEditing] = useState<{ file: string; edit: AnnotationEdit } | null>(null)
  const edit = editing?.file === file ? editing.edit : null
  const setEdit = useCallback(
    (next: AnnotationEdit | null) => setEditing(next ? { file, edit: next } : null),
    [file],
  )
  const drafts = useNoteDraftPlaces(
    book.id,
    edit ? noteDraftKey(book.id, edit, editedAnnotation(marks, edit)) : null,
  )
  const study = useMemo<StudyRows>(
    () =>
      fileStudyRows({
        bookId: book.id,
        file,
        marks,
        cards: passageCards ?? EMPTY_CARDS,
        drafts,
        edit,
        onEdit: setEdit,
        onClose: () => setEdit(null),
        onCite,
      }),
    [book.id, file, marks, passageCards, drafts, edit, setEdit, onCite],
  )
  const markdown = useBookMarkdown(
    book,
    chapter,
    file,
    section?.block ?? null,
    onCite,
    asides,
    flags,
    showNotes,
    study,
    fixes,
  )
  const openGenerate = useDialogsStore((s) => s.openGenerate)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const pageRef = useRef<HTMLElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  useAnnotationMarks(bodyRef, byBlock)
  // Read earlier chapter files too: a section often starts mid-page with its marker in a prior file.
  const upTo = useMemo(
    () => [chapter.front, ...chapter.sections.slice(0, Math.max(index, 0)).map((s) => s.file)],
    [chapter.front, chapter.sections, index],
  )
  const before = useFiles(useMemo(() => upTo.map((f) => `${book.id}:${f}`), [book.id, upTo]))
  const { bookPages, pdfPages } = useMemo(
    () =>
      chapterBlocks([
        ...upTo.map((f, i) => ({ file: f, text: before[i]?.data?.text })),
        { file, text },
      ]),
    [upTo, before, file, text],
  )
  const saveTimer = useRef<number | null>(null)
  const headings = useMemo(() => (text ? sectionHeadings(text).slice(1) : []), [text])

  useEffect(() => {
    if (section && progressLoaded) saveRef.current({ chapter: chapter.id, body: { file } })
  }, [chapter.id, file, section, progressLoaded])

  // Land once per place so saving scroll progress doesn't jump the viewport back.
  const landedRef = useRef<string | null>(null)
  const citedRef = useRef<string | null>(null)
  const savedScrollRef = useRef(savedScroll)
  savedScrollRef.current = savedScroll
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || text === undefined) return
    const place = `${file}|${at ? JSON.stringify(at) : ''}|${text.length}`
    if (landedRef.current === place) return
    if (!at && !progressLoaded) return
    landedRef.current = place
    citedRef.current = null
    const pending = takePendingPlace('sections', file)
    if (pending === 'top') {
      el.scrollTop = 0
      return
    }
    const kept = pending
      ? el.querySelector<HTMLElement>(`.reader-body [data-block="${CSS.escape(pending.block)}"]`)
      : null
    if (kept) {
      kept.scrollIntoView({ block: 'start' })
      return
    }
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
      citedRef.current = target.dataset.block
        ? `[data-block="${CSS.escape(target.dataset.block)}"]`
        : `[data-line="${CSS.escape(target.dataset.line ?? '')}"]`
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
    el.scrollTop = savedScrollRef.current ?? 0
  }, [file, text, at, progressLoaded])

  // Asides or marks arriving later can re-render the section and replace the cited node.
  useLayoutEffect(() => {
    const selector = citedRef.current
    if (!selector) return
    const target = scrollRef.current?.querySelector<HTMLElement>(`.reader-body ${selector}`)
    if (target && !target.classList.contains('reader-cited')) target.classList.add('reader-cited')
  })

  useEffect(
    () => () => {
      if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    },
    [],
  )

  const topBlock = useCallback((): string | null => {
    const el = scrollRef.current
    if (!el) return null
    const top = el.getBoundingClientRect().top
    const blocks = [...el.querySelectorAll<HTMLElement>('.reader-body [data-block]')].map((b) => ({
      id: b.dataset.block ?? '',
      bottom: b.getBoundingClientRect().bottom,
    }))
    return topBlockId(blocks, top)
  }, [])

  const handleScroll = useCallback(() => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      const el = scrollRef.current
      if (!el || recallingRef.current) return
      saveRef.current({
        chapter: chapter.id,
        body: { file, scrollY: el.scrollTop, block: topBlock() },
      })
    }, SCROLL_SAVE_MS)
  }, [chapter.id, file, topBlock])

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

  const openRecall = () => setRecall({ file, textShown: false, peeked: false })

  useEffect(() => {
    if (file && takeRecallRequest(book.id, file)) {
      setRecall({ file, textShown: false, peeked: false })
    }
  }, [book.id, file])

  const passage = (target: BlockTarget) =>
    passageContext(
      `${ref}#${target.block}`,
      section?.title ?? '',
      bookPages.get(target.block),
      target.block,
      target.quote,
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

  const sectionContext = { ref, label: section.title, quote: null, kind: 'section' as const }
  const warmUp = () => {
    setWarmupAsked(ref)
    sendToChat(WARMUP_PROMPT, { send: true, context: [sectionContext] })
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
        <article className="reader-page book-page-layout" ref={pageRef}>
          <header className="reader-head">
            <a className="reader-kicker reader-kicker-link" href={contentsHref}>
              {chapterName(chapter.title)}
            </a>
            <p className="reader-kicker">
              Section {index + 1} of {chapter.sections.length}
              {section.pages ? ` · ${pagesLabel(section.pages)}` : ''}
            </p>
            <h1 className="reader-title">{section.title}</h1>
          </header>

          <div className="reader-actions">
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                sendToChat('', {
                  send: false,
                  context: [{ ref, label: section.title, quote: null }],
                })
              }
            >
              <MessageSquare size={15} aria-hidden="true" />
              <span>Ask</span>
            </Button>
            <Button type="button" variant="ghost" onClick={() => openGenerate('quiz', ref)}>
              <ListChecks size={15} aria-hidden="true" />
              <span>Quiz</span>
            </Button>
            <Button type="button" variant="ghost" onClick={() => openGenerate('flashcards', ref)}>
              <Layers size={15} aria-hidden="true" />
              <span>Cards</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              aria-pressed={recalling !== null}
              onClick={() => (recalling ? setRecall(null) : openRecall())}
            >
              <Brain size={15} aria-hidden="true" />
              <span>Recall</span>
            </Button>
            <SectionMenu
              noteCount={noteCount}
              fixCount={fixCount}
              showNotes={showNotes}
              onToggleNotes={() => setShowNotes((shown) => !shown)}
              onWarmup={warmUp}
              onWholeChapter={() => {
                const block = topBlock()
                switchReadingMode('chapter', block ? { block } : null)
              }}
            />
          </div>

          {recalling && (
            <RecallPanel
              key={file}
              recallRef={ref}
              title={section.title}
              note={lastRecall ? lastRecallSentence(lastRecall) : null}
              buildPrompt={(text, peeked) =>
                recallPrompt(text, peeked, lastRecall?.gaps ?? null, recallTerms(terms, [file]))
              }
              textShown={recalling.textShown}
              peeked={recalling.peeked}
              onToggleText={() =>
                setRecall({
                  file,
                  textShown: !recalling.textShown,
                  peeked: recalling.peeked || !recalling.textShown,
                })
              }
              onClose={() => setRecall(null)}
              onSend={(prompt) => {
                setRecall(null)
                sendToChat(prompt, { send: true, context: [sectionContext] })
              }}
            />
          )}

          {text !== undefined && !recalling && warmup && <WarmupQuestions warmup={warmup} />}
          {text !== undefined && !recalling && offerWarmup(openedBefore, warmup) && (
            <WarmupInvite asked={warmupAsked === ref} onStart={warmUp} />
          )}

          <div
            className="reader-body book-body"
            ref={bodyRef}
            hidden={recalling !== null && !recalling.textShown}
          >
            {fileQuery.isPending && <StateLine className="reader-state">Loading…</StateLine>}
            {fileQuery.error && (
              <StateLine className="reader-state" error onRetry={() => void fileQuery.refetch()}>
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

          {text !== undefined && (
            <BlockActions
              bodyRef={bodyRef}
              pageRef={pageRef}
              pdfPage={(block) => pdfPages.get(block)}
              bookPage={(block) => bookPages.get(block)}
              onAsk={(target) => sendToChat('', { send: false, context: [passage(target)] })}
              onTag={(target) => setEdit({ ...target, id: null })}
              onExplore={(target) =>
                sendToChat(explorePrompt(target.quote), { send: true, context: [passage(target)] })
              }
              onCard={(target) =>
                sendToChat(cardPrompt(target.quote), { send: true, context: [passage(target)] })
              }
              onPdf={setPdfPage}
            />
          )}

          {text !== undefined && (
            <TermMarks bookId={book.id} bodyRef={bodyRef} pageRef={pageRef} onCite={onCite} />
          )}

          <PageSheet
            bookId={book.id}
            page={pdfPage}
            fromPdf={book.fromPdf}
            onClose={() => setPdfPage(null)}
          />

          {text !== undefined && !recalling && warmup && (
            <WarmupCheck
              onCheck={() =>
                sendToChat(warmupReviewPrompt(warmup.questions), {
                  send: true,
                  context: [sectionContext],
                })
              }
            />
          )}

          {text !== undefined && !recalling && (
            <RecallInvite
              status={lastRecall ? recallStatus(lastRecall) : null}
              onOpen={openRecall}
            />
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
                <span className="reader-pager-title">{chapterLabel(chapter.title).title}</span>
              </a>
            )}
            {next ? (
              <a
                className="reader-pager-link reader-pager-link--next"
                href={sectionHref(next.file)}
              >
                <span className="reader-pager-dir">
                  Next <ArrowRight size={14} aria-hidden="true" />
                </span>
                <span className="reader-pager-title">{next.title}</span>
              </a>
            ) : (
              nextChapter && (
                <a
                  className="reader-pager-link reader-pager-link--next"
                  href={formatRoute(
                    {
                      view: 'book',
                      bookId: book.id,
                      chapter: nextChapter.id,
                      section: null,
                      at: null,
                    },
                    notebookId,
                  )}
                >
                  <span className="reader-pager-dir">
                    Next chapter <ArrowRight size={14} aria-hidden="true" />
                  </span>
                  <span className="reader-pager-title">
                    {chapterLabel(nextChapter.title).title}
                  </span>
                </a>
              )
            )}
          </nav>
        </article>
      </div>

      <FixSheet
        bookId={book.id}
        chapter={chapter.id}
        fileText={text}
        flags={flags}
        fromPdf={book.fromPdf}
      />

      <nav className="reader-bar" aria-label="Section navigation">
        {prev ? (
          <a
            className={buttonVariants({ variant: 'ghost', size: 'icon' })}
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
            className={buttonVariants({ variant: 'ghost', size: 'icon' })}
            href={sectionHref(next.file)}
            aria-label={`Next: ${next.title}`}
          >
            <ArrowRight size={18} aria-hidden="true" />
          </a>
        ) : nextChapter ? (
          <a
            className={buttonVariants({ variant: 'ghost', size: 'icon' })}
            href={formatRoute(
              {
                view: 'book',
                bookId: book.id,
                chapter: nextChapter.id,
                section: null,
                at: null,
              },
              notebookId,
            )}
            aria-label={`Next chapter: ${chapterLabel(nextChapter.title).title}`}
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
