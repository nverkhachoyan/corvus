import { queryKeys } from '@corvus/client/query-keys'
import type { NotebookDto } from '@corvus/shared/notebooks'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createNotebook, deleteNotebook, listNotebooks, updateNotebook } from './client.ts'

export function useNotebooks() {
  return useQuery({
    queryKey: queryKeys.notebooks,
    queryFn: ({ signal }) => listNotebooks(signal),
    refetchOnWindowFocus: true,
  })
}

/** One notebook from the list, for its name in the chrome. */
export function useNotebook(id: string): NotebookDto | undefined {
  return useNotebooks().data?.find((n) => n.id === id)
}

export function useCreateNotebook() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => createNotebook({ name }),
    onSuccess: (created) => {
      queryClient.setQueryData<NotebookDto[]>(queryKeys.notebooks, (prev) =>
        prev ? [created, ...prev] : [created],
      )
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notebooks })
    },
  })
}

export function useRenameNotebook() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => updateNotebook(id, { name }),
    onMutate: async ({ id, name }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.notebooks })
      queryClient.setQueryData<NotebookDto[]>(queryKeys.notebooks, (prev) =>
        prev?.map((n) => (n.id === id ? { ...n, name } : n)),
      )
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notebooks })
    },
  })
}

export function useDeleteNotebook() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteNotebook(id),
    onSuccess: (_data, id) => {
      queryClient.setQueryData<NotebookDto[]>(queryKeys.notebooks, (prev) =>
        prev?.filter((n) => n.id !== id),
      )
      queryClient.removeQueries({ queryKey: queryKeys.status(id) })
      queryClient.removeQueries({ queryKey: queryKeys.threads(id) })
      queryClient.removeQueries({ queryKey: queryKeys.artifacts(id) })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.notebooks })
    },
  })
}
