import { queryKeys } from '@corvus/client/query-keys'
import type { ExplorerDto, ExplorerReportRequest } from '@corvus/shared/explorers'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import {
  deleteExplorer,
  getExplorer,
  listExplorers,
  reportExplorer,
  saveExplorerState,
} from './client.ts'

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
