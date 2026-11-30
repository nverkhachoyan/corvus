import type { AddSourceRequest, UploadSourceRequest } from '@corvus/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { addSource, reindexSource, removeSource, uploadSource } from './client.ts'
import { queryKeys } from './keys.ts'

export function useAddSource() {
  const queryClient = useQueryClient()
  const notebookId = useNotebookId()
  return useMutation({
    mutationFn: (body: AddSourceRequest) => addSource(notebookId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
    },
  })
}

export function useUploadSource() {
  const queryClient = useQueryClient()
  const notebookId = useNotebookId()
  return useMutation({
    mutationFn: (body: UploadSourceRequest) => uploadSource(notebookId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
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
      void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
    },
  })
}
