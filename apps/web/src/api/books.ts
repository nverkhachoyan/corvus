import type { CreateAsideRequest } from '@corvus/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import {
  askBookBlock,
  createAside,
  deleteAside,
  fixBookBlock,
  getAsides,
  getBook,
  getBookFlags,
  setBookFlagStatus,
} from './client.ts'
import { queryKeys } from './keys.ts'

/** A book's chapters and sections (ADR-0013). It changes only when Corvus writes it. */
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

/** A chapter's flags from its PDF extraction (ADR-0016): open ones first. */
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

export function useFixBlock(bookId: string, chapter: string) {
  const notebookId = useNotebookId()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (v: { block: string; text: string }) =>
      fixBookBlock(notebookId, bookId, v.block, { text: v.text }),
    onSettled: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.bookFlags(notebookId, bookId, chapter),
      })
      void queryClient.invalidateQueries({
        queryKey: queryKeys.asides(notebookId, bookId, chapter),
      })
      void queryClient.invalidateQueries({ queryKey: queryKeys.book(notebookId, bookId) })
      void queryClient.invalidateQueries({
        predicate: (q) =>
          q.queryKey[0] === 'file' && String(q.queryKey[1]).startsWith(`${bookId}:`),
      })
    },
  })
}
