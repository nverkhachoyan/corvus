import type { AsideDto, BookChapterDto, BookDto } from '@corvus/shared'
import { createElement, useCallback, useMemo } from 'react'
import { bookFigureUrl } from '../../api/client.ts'
import { useStatus } from '../../api/status.ts'
import { navigate, useNotebookId } from '../../state/route.ts'
import type { BookOptions } from '../../ui/Markdown.tsx'
import { AsideList } from './Aside.tsx'
import { anchorSection, bookTarget, figurePath, sectionSlug } from './book.logic.ts'
import { guideTarget } from './reader.logic.ts'

/** An `#anchor` in another section, scrolled to once that section has rendered. */
let pendingAnchor: string | null = null

/** Takes the anchor a link in another section asked for, once. */
export function takePendingAnchor(): string | null {
  const anchor = pendingAnchor
  pendingAnchor = null
  return anchor
}

/**
 * What the Markdown of one book file needs: the source ids its refs may name, where a clicked
 * ref goes (a book or guide in the Reader, anything else in the citation sheet), and how its
 * figures and `#anchor` links resolve.
 */
export function useBookMarkdown(
  book: BookDto,
  chapter: BookChapterDto,
  file: string,
  skipBlock: string | null,
  onCite: (ref: string) => void,
  asides: readonly AsideDto[] = [],
) {
  const notebookId = useNotebookId()
  const sources = useStatus().data?.sources
  const sourceIds = useMemo(
    () => [...new Set([book.id, ...(sources ?? []).map((s) => s.id)])],
    [book.id, sources],
  )
  const kindIds = useCallback(
    (kind: string) => new Set((sources ?? []).filter((s) => s.kind === kind).map((s) => s.id)),
    [sources],
  )

  const onSelectRef = useCallback(
    (ref: string) => {
      const toBook = bookTarget(ref, new Set([book.id, ...kindIds('book')]))
      if (toBook) {
        void navigate({ view: 'book', ...toBook })
        return
      }
      const toGuide = guideTarget(ref, kindIds('guide'))
      if (toGuide) void navigate({ view: 'read', ...toGuide })
      else onCite(ref)
    },
    [book.id, kindIds, onCite],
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

  const options = useMemo<BookOptions>(
    () => ({
      skipBlock,
      asideBlocks: new Set(byBlock.keys()),
      renderAsides: (block) =>
        createElement(AsideList, { asides: byBlock.get(block) ?? [], sourceIds, onCite }),
      resolveImage: (src) => {
        const path = figurePath(file, src)
        return path ? bookFigureUrl(notebookId, book.id, path) : null
      },
      onAnchorLink: (anchor) => {
        const target = anchorSection(chapter, anchor)
        const slug = target ? sectionSlug(target.file) : null
        if (!target || !slug || target.file === file) return false
        pendingAnchor = anchor
        void navigate({
          view: 'book',
          bookId: book.id,
          chapter: chapter.id,
          section: slug,
          at: null,
        })
        return true
      },
    }),
    [skipBlock, byBlock, sourceIds, onCite, file, notebookId, book.id, chapter],
  )

  return { sourceIds, onSelectRef, options }
}
