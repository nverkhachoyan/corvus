import type { ThreadDetailDto, ThreadDto } from '@corvus/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { deleteThread, listThreads, updateThread } from './client.ts'
import { queryKeys } from './keys.ts'

const THREADS_POLL_MS = 3_000

export function useThreads() {
  return useQuery({
    queryKey: queryKeys.threads,
    queryFn: ({ signal }) => listThreads(signal),
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.some((t) => t.running) ? THREADS_POLL_MS : false,
  })
}

export function useRenameThread() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => updateThread(id, { title }),
    onMutate: async ({ id, title }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.threads })
      queryClient.setQueryData<ThreadDto[]>(queryKeys.threads, (prev) =>
        prev?.map((t) => (t.id === id ? { ...t, title } : t)),
      )
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<ThreadDto[]>(queryKeys.threads, (prev) =>
        prev?.map((t) => (t.id === updated.id ? updated : t)),
      )
      queryClient.setQueryData<ThreadDetailDto>(queryKeys.thread(updated.id), (prev) =>
        prev ? { ...prev, thread: updated } : prev,
      )
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.threads })
    },
  })
}

export function useDeleteThread() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteThread(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.threads })
      queryClient.setQueryData<ThreadDto[]>(queryKeys.threads, (prev) =>
        prev?.filter((t) => t.id !== id),
      )
    },
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.thread(id) })
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.threads })
    },
  })
}
