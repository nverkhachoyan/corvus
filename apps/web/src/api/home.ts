import { queryKeys } from '@corvus/client/query-keys'
import type { NotebookDto, NotebookOverviewDto } from '@corvus/shared/notebooks'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import {
  getNotebookHome,
  getNotebookOverview,
  refreshNotebookOverview,
  removeCover,
  uploadCover,
} from './client.ts'

/** How often a running overview write is checked on. */
const OVERVIEW_POLL_MS = 3_000

/** The notebook's cached overview (M20); polls while one is being written. */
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

/** The notebook home's pick-up rows and suggested prompts (M20). */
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

/** Sets a notebook's cover image, or removes it with a null file. */
export function useSetCover() {
  return useCoverMutation((notebookId, file) =>
    file ? uploadCover(notebookId, file) : removeCover(notebookId),
  )
}
