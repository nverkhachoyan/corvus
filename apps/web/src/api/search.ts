import { queryKeys } from '@corvus/client/query-keys'
import { useQuery } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { searchSources } from './client.ts'

export function useSourceSearch(debouncedQuery: string, enabled: boolean) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.search(notebookId, debouncedQuery),
    queryFn: ({ signal }) => searchSources(notebookId, { query: debouncedQuery, limit: 8 }, signal),
    enabled: enabled && debouncedQuery.length >= 2,
  })
}
