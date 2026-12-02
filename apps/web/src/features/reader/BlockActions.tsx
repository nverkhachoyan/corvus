import { FileText, MessageSquare, SlidersHorizontal, Tag } from 'lucide-react'
import { type RefObject, useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { cleanQuote } from './annotate.logic.ts'

/** The paragraph the actions are for, and the words selected in it, if any. */
export type BlockTarget = { block: string; quote: string | null }

type Props = {
  /** The section's text, whose `[data-block]` paragraphs get the actions. */
  bodyRef: RefObject<HTMLElement | null>
  /** What the toolbar is placed in (positioned). */
  pageRef: RefObject<HTMLElement | null>
  pdfPage: (block: string) => number | undefined
  /** The printed page a block starts on, if the book has page numbers. */
  bookPage: (block: string) => number | undefined
  onAsk: (target: BlockTarget) => void
  onTag: (target: BlockTarget) => void
  onExplore: (target: BlockTarget) => void
  onPdf: (page: number) => void
}

/** The paragraph a node is in, inside the section text, leaving out asides and notes. */
function blockOf(body: HTMLElement, node: Node | null): HTMLElement | null {
  const el = node instanceof Element ? node : (node?.parentElement ?? null)
  const block = el?.closest<HTMLElement>('[data-block]') ?? null
  return block && body.contains(block) ? block : null
}

/**
 * A small toolbar on one paragraph of a section (M16): shown on the paragraph under the pointer,
 * the one tapped, or the one words are selected in, whose words it then carries along.
 */
export function BlockActions({
  bodyRef,
  pageRef,
  pdfPage,
  bookPage,
  onAsk,
  onTag,
  onExplore,
  onPdf,
}: Props) {
  const [target, setTarget] = useState<BlockTarget | null>(null)
  const [top, setTop] = useState(0)

  const show = useCallback((el: HTMLElement | null, quote: string | null) => {
    const block = el?.dataset.block
    setTarget((current) =>
      !block
        ? null
        : current?.block === block && current.quote === quote
          ? current
          : { block, quote },
    )
  }, [])

  useEffect(() => {
    const body = bodyRef.current
    const page = pageRef.current
    if (!body || !page) return
    const selecting = () => {
      const selection = document.getSelection()
      return selection && !selection.isCollapsed ? selection : null
    }
    const onOver = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || selecting()) return
      if (event.target instanceof Element && event.target.closest('.annotation-editor')) return
      const block = blockOf(body, event.target instanceof Node ? event.target : null)
      if (block) show(block, null)
    }
    const onClick = (event: MouseEvent) => {
      if (selecting() || !(event.target instanceof Element)) return
      if (event.target.closest('a, button, input, textarea, .aside-list, .annotations')) return
      show(blockOf(body, event.target), null)
    }
    const onLeave = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && !selecting()) setTarget(null)
    }
    const onSelection = () => {
      const selection = selecting()
      if (!selection) return
      const block = blockOf(body, selection.anchorNode)
      if (block && block === blockOf(body, selection.focusNode)) {
        show(block, cleanQuote(selection.toString()))
      }
    }
    body.addEventListener('pointerover', onOver)
    body.addEventListener('click', onClick)
    page.addEventListener('pointerleave', onLeave)
    document.addEventListener('selectionchange', onSelection)
    return () => {
      body.removeEventListener('pointerover', onOver)
      body.removeEventListener('click', onClick)
      page.removeEventListener('pointerleave', onLeave)
      document.removeEventListener('selectionchange', onSelection)
    }
  }, [bodyRef, pageRef, show])

  useLayoutEffect(() => {
    const page = pageRef.current
    const el = target
      ? bodyRef.current?.querySelector<HTMLElement>(`[data-block="${CSS.escape(target.block)}"]`)
      : null
    if (!page || !el) return
    setTop(el.getBoundingClientRect().top - page.getBoundingClientRect().top)
  }, [target, bodyRef, pageRef])

  if (!target) return null
  const page = pdfPage(target.block)
  const printed = bookPage(target.block)
  const act = (run: (t: BlockTarget) => void) => () => {
    run(target)
    setTarget(null)
    document.getSelection()?.removeAllRanges()
  }
  return (
    <div
      className="block-actions"
      role="toolbar"
      aria-label={target.quote ? 'Actions on the selected words' : 'Paragraph actions'}
      style={{ top }}
      // Keep the selection while a button is pressed.
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setTarget(null)
      }}
    >
      <button type="button" className="block-action" onClick={act(onAsk)}>
        <MessageSquare size={14} aria-hidden="true" />
        <span>Ask</span>
      </button>
      <button type="button" className="block-action" onClick={act(onTag)}>
        <Tag size={14} aria-hidden="true" />
        <span>{target.quote ? 'Highlight & tag' : 'Tag'}</span>
      </button>
      <button type="button" className="block-action" onClick={act(onExplore)}>
        <SlidersHorizontal size={14} aria-hidden="true" />
        <span>Explore</span>
      </button>
      {page !== undefined && (
        <button
          type="button"
          className="block-action"
          aria-label={`View PDF page ${page}`}
          onClick={act(() => onPdf(page))}
        >
          <FileText size={14} aria-hidden="true" />
          <span>{printed !== undefined ? `p. ${printed}` : 'PDF'}</span>
        </button>
      )}
      {page === undefined && printed !== undefined && (
        <span className="block-page">p. {printed}</span>
      )}
    </div>
  )
}
