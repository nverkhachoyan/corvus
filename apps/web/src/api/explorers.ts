import { queryKeys } from '@corvus/client/query-keys'
import type {
  ExplorerDto,
  ExplorerReportRequest,
  ExplorerSummaryDto,
} from '@corvus/shared/explorers'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson, requestVoid } from './http.ts'

function getExplorer(id: string, signal?: AbortSignal): Promise<ExplorerDto> {
  return requestJson<ExplorerDto>(`/api/explorers/${encodeURIComponent(id)}`, { signal })
}

function listExplorers(notebookId: string, signal?: AbortSignal): Promise<ExplorerSummaryDto[]> {
  return requestJson<ExplorerSummaryDto[]>(inNotebook(notebookId, '/explorers'), { signal })
}

function deleteExplorer(id: string): Promise<void> {
  return requestVoid(`/api/explorers/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

function saveExplorerState(id: string, state: unknown): Promise<void> {
  return requestVoid(`/api/explorers/${encodeURIComponent(id)}/state`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state }),
    keepalive: true,
  })
}

function reportExplorer(threadId: string, body: ExplorerReportRequest): Promise<void> {
  return requestVoid(`/api/threads/${encodeURIComponent(threadId)}/explorer-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function useExplorer(id: string | null) {
  return useQuery({
    queryKey: queryKeys.explorer(id ?? ''),
    queryFn: ({ signal }) => getExplorer(id ?? '', signal),
    enabled: id !== null,
    staleTime: Number.POSITIVE_INFINITY,
  })
}

export function useSaveExplorerState() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, state }: { id: string; state: unknown }) => saveExplorerState(id, state),
    onMutate: ({ id, state }) => {
      queryClient.setQueryData<ExplorerDto>(queryKeys.explorer(id), (old) =>
        old ? { ...old, state } : old,
      )
    },
  })
}

export function useReportExplorer() {
  return useMutation({
    mutationFn: ({ threadId, report }: { threadId: string; report: ExplorerReportRequest }) =>
      reportExplorer(threadId, report),
  })
}

export function useExplorers() {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.explorers(notebookId),
    queryFn: ({ signal }) => listExplorers(notebookId, signal),
    enabled: notebookId !== '',
  })
}

export function useDeleteExplorer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteExplorer(id),
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.explorer(id) })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.explorerLists })
      void queryClient.invalidateQueries({ queryKey: queryKeys.asideLists })
    },
  })
}
