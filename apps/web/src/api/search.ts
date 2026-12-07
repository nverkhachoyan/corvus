import { queryKeys } from '@corvus/client/query-keys'
import type { Role } from '@corvus/shared/common'
import type { SearchHitDto } from '@corvus/shared/sources'
import { useQuery } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson } from './http.ts'

function searchSources(
  notebookId: string,
  params: {
    query: string
    roles?: Role[]
    sources?: string[]
    limit?: number
  },
  signal?: AbortSignal,
): Promise<SearchHitDto[]> {
  const qs = new URLSearchParams({ q: params.query })
  if (params.roles) {
    for (const role of params.roles) {
      qs.append('role', role)
    }
  }
  if (params.sources) {
    for (const source of params.sources) {
      qs.append('source', source)
    }
  }
  if (params.limit !== undefined) {
    qs.set('limit', String(params.limit))
  }
  return requestJson<SearchHitDto[]>(inNotebook(notebookId, `/search?${qs.toString()}`), {
    signal,
  })
}

export function useSourceSearch(debouncedQuery: string, enabled: boolean) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.search(notebookId, debouncedQuery),
    queryFn: ({ signal }) => searchSources(notebookId, { query: debouncedQuery, limit: 8 }, signal),
    enabled: enabled && debouncedQuery.length >= 2,
  })
}
