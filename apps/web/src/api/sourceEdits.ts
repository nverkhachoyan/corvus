import { queryKeys } from '@corvus/client/query-keys'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getSourceEdit, listThreadSourceEdits, undoSourceEdit } from './client.ts'

/** The agent's edits in a thread, to show which are undone. */
export function useThreadSourceEdits(threadId: string | null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.threadSourceEdits(threadId ?? ''),
    queryFn: ({ signal }) => listThreadSourceEdits(threadId ?? '', signal),
    enabled: enabled && threadId !== null,
    staleTime: 10_000,
  })
}

/** One edit with the file's text before and after, for its diff. */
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
