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

/** A built explorer; null id waits until the tool result names it. */
export function useExplorer(id: string | null) {
  return useQuery({
    queryKey: queryKeys.explorer(id ?? ''),
    queryFn: ({ signal }) => getExplorer(id ?? '', signal),
    enabled: id !== null,
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/** Saves an explorer's state and keeps the cached explorer in step, so a remount restores it. */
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

/** Tells the running turn's render_explorer how its explorer rendered in this browser. */
export function useReportExplorer() {
  return useMutation({
    mutationFn: ({ threadId, report }: { threadId: string; report: ExplorerReportRequest }) =>
      reportExplorer(threadId, report),
  })
}

/** The notebook's saved explorers, for the Library, with where each is pinned. */
export function useExplorers() {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.explorers(notebookId),
    queryFn: ({ signal }) => listExplorers(notebookId, signal),
    enabled: notebookId !== '',
  })
}

/** Deletes a saved explorer; asides that mounted it keep their note. */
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
