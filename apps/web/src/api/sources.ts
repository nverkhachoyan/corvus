import type { AddSourceRequest, UploadSourceRequest } from '@corvus/shared'
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { addSource, reindexSource, removeSource, uploadSource } from './client.ts'
import { queryKeys } from './keys.ts'

/** A source came or went: the status, and the notebook home's overview and rows (M20). */
export function invalidateSourceViews(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
  void queryClient.invalidateQueries({ queryKey: queryKeys.overviews })
  void queryClient.invalidateQueries({ queryKey: queryKeys.homes })
}

export function useAddSource() {
  const queryClient = useQueryClient()
  const notebookId = useNotebookId()
  return useMutation({
    mutationFn: (body: AddSourceRequest) => addSource(notebookId, body),
    onSuccess: () => {
      invalidateSourceViews(queryClient)
    },
  })
}

export function useUploadSource() {
  const queryClient = useQueryClient()
  const notebookId = useNotebookId()
  return useMutation({
    mutationFn: (body: UploadSourceRequest) => uploadSource(notebookId, body),
    onSuccess: () => {
      invalidateSourceViews(queryClient)
    },
  })
}

export function useReindexSource() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => reindexSource(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
    },
  })
}

export function useRemoveSource() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => removeSource(id),
    onSuccess: () => {
      invalidateSourceViews(queryClient)
    },
  })
}
