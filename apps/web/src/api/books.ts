import { useQuery } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { getAsides, getBook } from './client.ts'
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
