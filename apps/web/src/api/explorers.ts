import type { ExplorerDto, ExplorerReportRequest } from '@corvus/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getExplorer, reportExplorer, saveExplorerState } from './client.ts'
import { queryKeys } from './keys.ts'

/** A built explorer (ADR-0015); null id waits until the tool result names it. */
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
