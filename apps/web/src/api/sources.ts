import type { AddSourceRequest } from '@corvus/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { addSource, reindexSource, removeSource } from './client.ts'
import { queryKeys } from './keys.ts'

export function useAddSource() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: AddSourceRequest) => addSource(body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.status })
    },
  })
}

export function useReindexSource() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => reindexSource(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.status })
    },
  })
}

export function useRemoveSource() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => removeSource(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.status })
    },
  })
}
