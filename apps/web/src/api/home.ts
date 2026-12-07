import { queryKeys } from '@corvus/client/query-keys'
import type { NotebookDto, NotebookHomeDto, NotebookOverviewDto } from '@corvus/shared/notebooks'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson } from './http.ts'

const OVERVIEW_POLL_MS = 3_000

function uploadCover(notebookId: string, file: Blob): Promise<NotebookDto> {
  return requestJson<NotebookDto>(inNotebook(notebookId, '/cover'), {
    method: 'POST',
    body: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
  })
}

function removeCover(notebookId: string): Promise<NotebookDto> {
  return requestJson<NotebookDto>(inNotebook(notebookId, '/cover'), { method: 'DELETE' })
}

function getNotebookOverview(
  notebookId: string,
  signal?: AbortSignal,
): Promise<NotebookOverviewDto> {
  return requestJson<NotebookOverviewDto>(inNotebook(notebookId, '/overview'), { signal })
}

function refreshNotebookOverview(notebookId: string): Promise<NotebookOverviewDto> {
  return requestJson<NotebookOverviewDto>(inNotebook(notebookId, '/overview/refresh'), {
    method: 'POST',
  })
}

function getNotebookHome(notebookId: string, signal?: AbortSignal): Promise<NotebookHomeDto> {
  return requestJson<NotebookHomeDto>(inNotebook(notebookId, '/home'), { signal })
}

export function useNotebookOverview(enabled = true) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.overview(notebookId),
    queryFn: ({ signal }) => getNotebookOverview(notebookId, signal),
    enabled,
    refetchOnMount: 'always',
    refetchInterval: (query) => (query.state.data?.writing ? OVERVIEW_POLL_MS : false),
  })
}

export function useRefreshOverview() {
  const queryClient = useQueryClient()
  const notebookId = useNotebookId()
  return useMutation({
    mutationFn: () => refreshNotebookOverview(notebookId),
    onSuccess: (overview: NotebookOverviewDto) => {
      queryClient.setQueryData(queryKeys.overview(notebookId), overview)
    },
  })
}

export function useNotebookHome(enabled = true) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.home(notebookId),
    queryFn: ({ signal }) => getNotebookHome(notebookId, signal),
    enabled,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  })
}

function useCoverMutation(fn: (notebookId: string, file: Blob | null) => Promise<NotebookDto>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ notebookId, file }: { notebookId: string; file: Blob | null }) =>
      fn(notebookId, file),
    onSuccess: (updated) => {
      queryClient.setQueryData<NotebookDto[]>(queryKeys.notebooks, (prev) =>
        prev?.map((n) => (n.id === updated.id ? updated : n)),
      )
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notebooks })
    },
  })
}

export function useSetCover() {
  return useCoverMutation((notebookId, file) =>
    file ? uploadCover(notebookId, file) : removeCover(notebookId),
  )
}
