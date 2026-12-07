import { queryKeys } from '@corvus/client/query-keys'
import type { SourceEditDetailDto, SourceEditDto } from '@corvus/shared/sources'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { requestJson } from './http.ts'

function listThreadSourceEdits(threadId: string, signal?: AbortSignal): Promise<SourceEditDto[]> {
  return requestJson<SourceEditDto[]>(`/api/threads/${encodeURIComponent(threadId)}/source-edits`, {
    signal,
  })
}

function getSourceEdit(id: string, signal?: AbortSignal): Promise<SourceEditDetailDto> {
  return requestJson<SourceEditDetailDto>(`/api/source-edits/${encodeURIComponent(id)}`, {
    signal,
  })
}

function undoSourceEdit(id: string): Promise<SourceEditDto> {
  return requestJson<SourceEditDto>(`/api/source-edits/${encodeURIComponent(id)}/undo`, {
    method: 'POST',
  })
}

export function useThreadSourceEdits(threadId: string | null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.threadSourceEdits(threadId ?? ''),
    queryFn: ({ signal }) => listThreadSourceEdits(threadId ?? '', signal),
    enabled: enabled && threadId !== null,
    staleTime: 10_000,
  })
}

export function useSourceEdit(id: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.sourceEdit(id),
    queryFn: ({ signal }) => getSourceEdit(id, signal),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  })
}

export function useUndoSourceEdit() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => undoSourceEdit(id),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['sourceEdits'] })
      // The file reads differently now, and its source's uncommitted changes moved.
      void queryClient.invalidateQueries({ queryKey: ['file'] })
      void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
    },
  })
}
