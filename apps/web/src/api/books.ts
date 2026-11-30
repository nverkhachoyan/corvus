import { useQuery } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { getBook } from './client.ts'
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
