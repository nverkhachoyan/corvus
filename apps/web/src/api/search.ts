import { useQuery } from '@tanstack/react-query'
import { searchSources } from './client.ts'
import { queryKeys } from './keys.ts'

export function useSourceSearch(debouncedQuery: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.search(debouncedQuery),
    queryFn: ({ signal }) => searchSources({ query: debouncedQuery, limit: 8 }, signal),
    enabled: enabled && debouncedQuery.length >= 2,
  })
}
