import { queryKeys } from '@corvus/client/query-keys'
import type { StatusDto } from '@corvus/shared/notebooks'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson } from './http.ts'

const STATUS_POLL_MS = 10_000

function getStatus(notebookId: string, signal?: AbortSignal): Promise<StatusDto> {
  return requestJson<StatusDto>(inNotebook(notebookId, '/status'), { signal })
}

export function queryErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

export function useStatus() {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.status(notebookId),
    queryFn: ({ signal }) => getStatus(notebookId, signal),
    refetchInterval: STATUS_POLL_MS,
    refetchOnWindowFocus: true,
  })
}

export function useBookIds(): ReadonlySet<string> {
  const sources = useStatus().data?.sources
  return useMemo(
    () => new Set((sources ?? []).filter((s) => s.kind === 'book').map((s) => s.id)),
    [sources],
  )
}
