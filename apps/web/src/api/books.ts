import { queryKeys } from '@corvus/client/query-keys'
import type {
  CreateAsideRequest,
  ReadingProgressDto,
  SaveProgressRequest,
} from '@corvus/shared/books'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import {
  askBookBlock,
  createAside,
  deleteAside,
  fixBookBlock,
  getAsides,
  getBook,
  getBookFixes,
  getBookFlags,
  getBookProgress,
  saveBookProgress,
  setBookFlagStatus,
  undoBookFix,
} from './client.ts'

/** A book's chapters and sections. It changes only when Corvus writes it. */
export function useBook(id: string | null) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.book(notebookId, id ?? ''),
    queryFn: ({ signal }) => getBook(notebookId, id ?? '', signal),
    enabled: id !== null && notebookId !== '',
    staleTime: 60_000,
  })
}

/** A chapter's asides, each placed and checked against the book as it is now. */
export function useAsides(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.asides(notebookId, bookId, chapter),
    queryFn: ({ signal }) => getAsides(notebookId, bookId, chapter, signal),
    enabled: notebookId !== '',
    staleTime: 30_000,
  })
}

/** Where the learner is in each chapter of a book, kept on the server (M16). */
export function useBookProgress(bookId: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.progress(notebookId, bookId),
    queryFn: ({ signal }) => getBookProgress(notebookId, bookId, signal),
    enabled: notebookId !== '',
    staleTime: 60_000,
  })
}

/**
 * Saves a visit or a scroll. The cached progress changes at once, so the Reader never waits for
 * the server; the server's answer replaces it.
 */
export function useSaveProgress(bookId: string) {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  const key = queryKeys.progress(notebookId, bookId)
  return useMutation({
    mutationFn: ({ chapter, body }: { chapter: string; body: SaveProgressRequest }) =>
      saveBookProgress(notebookId, bookId, chapter, body),
    onMutate: ({ chapter, body }) => {
      // Until the saved progress has loaded, leave the cache alone: filling it would hide it.
      queryClient.setQueryData<ReadingProgressDto[]>(key, (old) => {
        if (!old) return old
        const list = old
        const current = list.find((p) => p.chapter === chapter)
        const next: ReadingProgressDto = {
          chapter,
          lastFile: body.file,
          block: body.block === undefined ? (current?.block ?? null) : body.block,
          opened: current?.opened.includes(body.file)
            ? current.opened
            : [...(current?.opened ?? []), body.file],
          scroll:
            body.scrollY === undefined
              ? (current?.scroll ?? {})
              : { ...current?.scroll, [body.file]: Math.round(body.scrollY) },
          updatedAt: new Date().toISOString(),
        }
        return [next, ...list.filter((p) => p.chapter !== chapter)]
      })
    },
    onSuccess: (saved) => {
      queryClient.setQueryData<ReadingProgressDto[]>(key, (old) =>
        old ? [saved, ...old.filter((p) => p.chapter !== saved.chapter)] : old,
      )
    },
  })
}

/** Pins an aside; the book's asides and the Library's explorers refresh. */
export function useCreateAside() {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ bookId, body }: { bookId: string; body: CreateAsideRequest }) =>
      createAside(notebookId, bookId, body),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.asideLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.explorerLists })
    },
  })
}

/** Removes an aside (an explorer it mounted stays in the Library). */
export function useDeleteAside() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteAside(id),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.asideLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.explorerLists })
    },
  })
}

/** A chapter's flags from its PDF extraction: open ones first. */
export function useBookFlags(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.bookFlags(notebookId, bookId, chapter),
    queryFn: ({ signal }) => getBookFlags(notebookId, bookId, chapter, signal),
    enabled: notebookId !== '',
    staleTime: 30_000,
  })
}

/** Accepts a flag as it is, or reopens it. */
export function useSetFlagStatus(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (v: { flagId: string; status: 'open' | 'accepted' }) =>
      setBookFlagStatus(notebookId, bookId, v.flagId, v.status),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.bookFlags(notebookId, bookId, chapter),
      })
    },
  })
}

/** Saves a person's new text for a block; the chapter is written again around it. */
/** Asks the agent to redo a block; nothing is saved, so nothing to refetch. */
export function useAskBlock(bookId: string) {
  const notebookId = useNotebookId()
  return useMutation({
    mutationFn: (v: { block: string; provider?: string; model?: string }) =>
      askBookBlock(notebookId, bookId, v.block, { provider: v.provider, model: v.model }),
  })
}

/** Everything a rewritten chapter changes: its flags, fixes, asides, marks and files. */
function useChapterRewritten(bookId: string, chapter: string): () => void {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.bookFlags(notebookId, bookId, chapter),
    })
    void queryClient.invalidateQueries({
      queryKey: queryKeys.bookFixes(notebookId, bookId, chapter),
    })
    void queryClient.invalidateQueries({
      queryKey: queryKeys.asides(notebookId, bookId, chapter),
    })
    void queryClient.invalidateQueries({ queryKey: queryKeys.annotationLists })
    void queryClient.invalidateQueries({ queryKey: queryKeys.book(notebookId, bookId) })
    void queryClient.invalidateQueries({
      predicate: (q) => q.queryKey[0] === 'file' && String(q.queryKey[1]).startsWith(`${bookId}:`),
    })
  }
}

export function useFixBlock(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  const rewritten = useChapterRewritten(bookId, chapter)
  return useMutation({
    mutationFn: (v: { block: string; text: string; joinAbove?: boolean }) =>
      fixBookBlock(notebookId, bookId, v.block, { text: v.text, joinAbove: v.joinAbove }),
    onSettled: rewritten,
  })
}

/** A chapter's saved fixes, oldest first. */
export function useBookFixes(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.bookFixes(notebookId, bookId, chapter),
    queryFn: ({ signal }) => getBookFixes(notebookId, bookId, chapter, signal),
    enabled: notebookId !== '',
    staleTime: 30_000,
  })
}

/** Undoes a fix: the extracted text comes back and its flags open again. */
export function useUndoFix(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  const rewritten = useChapterRewritten(bookId, chapter)
  return useMutation({
    mutationFn: (fixId: string) => undoBookFix(notebookId, bookId, fixId),
    onSettled: rewritten,
  })
}
