import type {
  AsideDto,
  BookChapterDto,
  BookDto,
  BookFixDto,
  BookFlagDto,
} from '@corvus/shared/books'
import { createElement, Fragment, type ReactNode, useCallback, useMemo } from 'react'
import { bookFigureUrl } from '../../api/client.ts'
import { useStatus } from '../../api/status.ts'
import { navigate, useNotebookId } from '../../state/route.ts'
import type { BookOptions } from '../../ui/Markdown.tsx'
import { AsideList } from './Aside.tsx'
import { anchorTarget, bookTarget, figurePath } from './book.logic.ts'
import { FixedRow, FlagRow } from './Flags.tsx'
import { fixesByBlock, openFlagsByBlock } from './flags.logic.ts'

/** An `#anchor` in another section, scrolled to once that section has rendered. */
let pendingAnchor: string | null = null

/** Takes the anchor a link in another section asked for, once. */
export function takePendingAnchor(): string | null {
  const anchor = pendingAnchor
  pendingAnchor = null
  return anchor
}

/** The learner's own rows under blocks (M16): their marks, and the editor open on one. */
export type StudyRows = { blocks: ReadonlySet<string>; render: (block: string) => ReactNode }

/**
 * What the Markdown of one book file needs: the source ids its refs may name, where a clicked
 * ref goes (a book in the Reader, anything else in the citation sheet), and how its
 * figures and `#anchor` links resolve.
 */
export function useBookMarkdown(
  book: BookDto,
  chapter: BookChapterDto,
  file: string,
  skipBlock: string | null,
  onCite: (ref: string) => void,
  asides: readonly AsideDto[] = [],
  flags: readonly BookFlagDto[] = [],
  showNotes = false,
  study?: StudyRows,
  fixes: readonly BookFixDto[] = [],
  /** On a page showing several files: scrolls to an anchor on it, true when it was there. */
  onLocalAnchor?: (anchor: string) => boolean,
) {
  const notebookId = useNotebookId()
  const sources = useStatus().data?.sources
  const sourceIds = useMemo(
    () => [...new Set([book.id, ...(sources ?? []).map((s) => s.id)])],
    [book.id, sources],
  )
  const bookIds = useMemo(
    () => new Set([book.id, ...(sources ?? []).filter((s) => s.kind === 'book').map((s) => s.id)]),
    [book.id, sources],
  )

  const onSelectRef = useCallback(
    (ref: string) => {
      const toBook = bookTarget(ref, bookIds)
      if (toBook) void navigate({ view: 'book', ...toBook })
      else onCite(ref)
    },
    [bookIds, onCite],
  )

  // Each block's asides; one whose block is gone shows at the top of its section.
  const byBlock = useMemo(() => {
    const map = new Map<string, AsideDto[]>()
    for (const aside of asides) {
      if (aside.file !== file) continue
      const key = aside.missing && skipBlock ? skipBlock : aside.block
      map.set(key, [...(map.get(key) ?? []), aside])
    }
    return map
  }, [asides, file, skipBlock])

  // Open flags from the PDF extraction show under their block, above its asides, once the
  // reader asks for the extraction notes.
  const flagged = useMemo(() => openFlagsByBlock(flags, file), [flags, file])
  // Blocks the reader fixed, with the way to undo it, show with the notes too.
  const fixed = useMemo(() => fixesByBlock(fixes, file), [fixes, file])

  const options = useMemo<BookOptions>(
    () => ({
      skipBlock,
      asideBlocks: new Set([
        ...byBlock.keys(),
        ...(showNotes ? flagged.keys() : []),
        ...(showNotes ? fixed.keys() : []),
        ...(study?.blocks ?? []),
      ]),
      renderAsides: (block) => {
        const own = showNotes ? flagged.get(block) : undefined
        const fix = showNotes ? fixed.get(block) : undefined
        return createElement(
          Fragment,
          null,
          study?.blocks.has(block) ? study.render(block) : null,
          own ? createElement(FlagRow, { block, flags: own }) : null,
          fix ? createElement(FixedRow, { bookId: book.id, chapter: chapter.id, fix }) : null,
          createElement(AsideList, { asides: byBlock.get(block) ?? [], sourceIds, onCite }),
        )
      },
      resolveImage: (src) => {
        const path = figurePath(file, src)
        return path ? bookFigureUrl(notebookId, book.id, path) : null
      },
      onAnchorLink: (anchor) => {
        const target = anchorTarget(book.chapters, chapter, anchor)
        if (!target || target.file === file) return false
        if (onLocalAnchor?.(anchor)) return true
        // A chapter's front opens as its contents page, which has no anchors to scroll to.
        pendingAnchor = target.section ? anchor : null
        void navigate({
          view: 'book',
          bookId: book.id,
          chapter: target.chapter,
          section: target.section,
          at: null,
        })
        return true
      },
    }),
    [
      skipBlock,
      byBlock,
      flagged,
      fixed,
      showNotes,
      study,
      sourceIds,
      onCite,
      file,
      notebookId,
      book.id,
      book.chapters,
      chapter,
      onLocalAnchor,
    ],
  )

  return { sourceIds, onSelectRef, options }
}
