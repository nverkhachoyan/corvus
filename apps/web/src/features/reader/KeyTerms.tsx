import './key-terms.css'
import type { BookChapterDto, BookDto, BookTermDto } from '@corvus/shared/books'
import { BookA, X } from 'lucide-react'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useBookTerms, useDeleteTerm } from '../../api/books.ts'
import { queryErrorMessage } from '../../api/status.ts'
import { confirm } from '../../state/confirm.ts'
import { sendToChat } from '../../state/draft.ts'
import { StateLine } from '../../ui/StateLine.tsx'
import {
  chapterTerms,
  findTermsPrompt,
  shakyNote,
  termCardsPrompt,
  termRef,
  termSpans,
  termsSentence,
} from './keyTerms.logic.ts'
import { confirmingLabel, drillLabel, shakyLabel, termDrillPrompt } from './termsPanel.logic.ts'

const HIGHLIGHT = 'corvus-term'
const SKIP = 'h1, h2, h3, h4, h5, h6, pre, a, button'
const EMPTY: readonly BookTermDto[] = []

type Mark = { range: Range; term: BookTermDto; block: string | null }
type Open = { term: BookTermDto; block: string | null; left: number; top: number }

function useTermMarks(
  bodyRef: RefObject<HTMLElement | null>,
  terms: readonly BookTermDto[],
): RefObject<Mark[]> {
  const marks = useRef<Mark[]>([])
  useLayoutEffect(() => {
    const body = bodyRef.current
    marks.current = []
    if (!body || terms.length === 0) return
    const nodes: (Text | null)[] = []
    const pieces: string[] = []
    for (const el of body.querySelectorAll<HTMLElement>('[data-block]')) {
      if (el.parentElement?.closest('[data-block]')) continue
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!(node instanceof Text) || node.parentElement?.closest(SKIP)) continue
        nodes.push(node)
        pieces.push(node.data)
      }
      nodes.push(null)
      pieces.push(' ')
    }
    const byId = new Map(terms.map((t) => [t.id, t]))
    for (const span of termSpans(pieces, terms)) {
      const start = nodes[span.start.piece]
      const end = nodes[span.end.piece]
      const term = byId.get(span.id)
      if (!start || !end || !term) continue
      const range = document.createRange()
      range.setStart(start, span.start.offset)
      range.setEnd(end, span.end.offset)
      const block = start.parentElement?.closest<HTMLElement>('[data-block]')?.dataset.block
      marks.current.push({ range, term, block: block ?? null })
    }
    if (!('highlights' in CSS)) return
    CSS.highlights.set(HIGHLIGHT, new Highlight(...marks.current.map((m) => m.range)))
    return () => {
      CSS.highlights.delete(HIGHLIGHT)
    }
  })
  return marks
}

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  if (typeof document.caretPositionFromPoint === 'function') {
    const pos = document.caretPositionFromPoint(x, y)
    return pos ? { node: pos.offsetNode, offset: pos.offset } : null
  }
  if (typeof document.caretRangeFromPoint === 'function') {
    const range = document.caretRangeFromPoint(x, y)
    return range ? { node: range.startContainer, offset: range.startOffset } : null
  }
  return null
}

/** Marks the first use of each key term in the body; a click on one shows its definition. */
export function TermMarks({
  bookId,
  bodyRef,
  pageRef,
  onCite,
}: {
  bookId: string
  bodyRef: RefObject<HTMLElement | null>
  pageRef: RefObject<HTMLElement | null>
  onCite: (ref: string) => void
}) {
  const terms = useBookTerms(bookId).data ?? EMPTY
  const marks = useTermMarks(bodyRef, terms)
  const [open, setOpen] = useState<Open | null>(null)

  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const onClick = (event: MouseEvent) => {
      const selection = document.getSelection()
      if (selection && !selection.isCollapsed) return
      const caret = caretAt(event.clientX, event.clientY)
      const hit = caret
        ? marks.current.find((m) => m.range.isPointInRange(caret.node, caret.offset))
        : undefined
      const page = pageRef.current?.getBoundingClientRect()
      if (!hit || !page) return
      const rect = hit.range.getBoundingClientRect()
      const popWidth = Math.min(320, page.width)
      setOpen({
        term: hit.term,
        block: hit.block,
        left: Math.max(0, Math.min(rect.left - page.left, page.width - popWidth)),
        top: rect.bottom - page.top + 6,
      })
    }
    body.addEventListener('click', onClick)
    return () => body.removeEventListener('click', onClick)
  }, [bodyRef, pageRef, marks])

  useEffect(() => {
    if (!open) return
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return
      if (event.target instanceof Element && event.target.closest('.term-pop')) return
      setOpen(null)
    }
    const timer = window.setTimeout(() => document.addEventListener('click', close), 0)
    document.addEventListener('keydown', close)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('click', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  if (!open) return null
  const grasp = shakyNote(open.term)
  return (
    <div
      className="term-pop"
      role="dialog"
      aria-label={open.term.term}
      style={{ left: open.left, top: open.top }}
    >
      <div className="term-pop-head">
        <p className="term-pop-term">{open.term.term}</p>
        <button
          type="button"
          className="term-pop-close"
          aria-label="Close definition"
          onClick={() => setOpen(null)}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <p className="term-pop-definition">{open.term.definition}</p>
      {grasp && <p className="term-pop-grasp">{grasp}</p>}
      {open.block !== open.term.block && (
        <button
          type="button"
          className="term-pop-link"
          onClick={() => {
            setOpen(null)
            onCite(termRef(bookId, open.term))
          }}
        >
          Where it's introduced
        </button>
      )}
    </div>
  )
}

/** The chapter's key terms on its contents page, with asks for more and for cards. */
export function ChapterTerms({
  book,
  chapter,
  onCite,
}: {
  book: BookDto
  chapter: BookChapterDto
  onCite: (ref: string) => void
}) {
  const all = useBookTerms(book.id).data
  const remove = useDeleteTerm(book.id)
  if (all === undefined) return null
  const terms = chapterTerms(all, chapter)
  const find = () => {
    const { text, files } = findTermsPrompt(chapter, terms)
    const titles = new Map(chapter.sections.map((s) => [s.file, s.title]))
    sendToChat(text, {
      send: true,
      context: (files.length > 0 ? files : [chapter.front]).map((file) => ({
        ref: `${book.id}:${file}`,
        label: titles.get(file) ?? chapter.title,
        quote: null,
        kind: 'section' as const,
      })),
    })
  }
  async function handleRemoveTerm(term: BookTermDto): Promise<void> {
    const ok = await confirm({
      title: `Remove "${term.term}"?`,
      description: 'It leaves this chapter’s key terms list.',
      confirmLabel: 'Remove',
      destructive: true,
    })
    if (ok) remove.mutate(term.id)
  }

  return (
    <section className="reader-terms" aria-label="Key terms">
      {remove.error && (
        <StateLine error>
          {queryErrorMessage(remove.error, 'Couldn’t remove that key term.')}
        </StateLine>
      )}
      <div className="reader-terms-head">
        <BookA size={15} aria-hidden="true" />
        <span className="reader-terms-text">{termsSentence(terms.length)}</span>
        <Button type="button" variant="outline" size="sm" onClick={find}>
          {terms.length > 0 ? 'Find more' : 'Find key terms'}
        </Button>
        {terms.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => sendToChat(termDrillPrompt(book.id, terms).text, { send: true })}
          >
            {drillLabel(terms.length)}
          </Button>
        )}
        {terms.length > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => sendToChat(termCardsPrompt(book.id, terms), { send: true })}
          >
            Make cards from these
          </Button>
        )}
      </div>
      {terms.length > 0 && (
        <dl className="reader-terms-list">
          {terms.map((t) => {
            const shaky = shakyLabel(t)
            const checking = confirmingLabel(t)
            return (
              <div key={t.id} className="reader-term">
                <dt>
                  <button type="button" onClick={() => onCite(termRef(book.id, t))}>
                    {t.term}
                  </button>
                  {shaky && <span className="reader-term-grasp">{shaky}</span>}
                  {checking && (
                    <span className="reader-term-grasp reader-term-grasp--checking">
                      {checking}
                    </span>
                  )}
                </dt>
                <dd>{t.definition}</dd>
                <button
                  type="button"
                  className="reader-term-remove"
                  aria-label={`Remove ${t.term} from key terms`}
                  disabled={remove.isPending}
                  onClick={() => void handleRemoveTerm(t)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )
          })}
        </dl>
      )}
    </section>
  )
}
