import { queryKeys } from '@corvus/client/query-keys'
import type {
  CreateNotebookRequest,
  NotebookDto,
  UpdateNotebookRequest,
} from '@corvus/shared/notebooks'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { requestJson, requestVoid } from './http.ts'

function listNotebooks(signal?: AbortSignal): Promise<NotebookDto[]> {
  return requestJson<NotebookDto[]>('/api/notebooks', { signal })
}

function createNotebook(body: CreateNotebookRequest): Promise<NotebookDto> {
  return requestJson<NotebookDto>('/api/notebooks', {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function updateNotebook(id: string, body: UpdateNotebookRequest): Promise<NotebookDto> {
  return requestJson<NotebookDto>(`/api/notebooks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

function deleteNotebook(id: string): Promise<void> {
  return requestVoid(`/api/notebooks/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function useNotebooks() {
  return useQuery({
    queryKey: queryKeys.notebooks,
    queryFn: ({ signal }) => listNotebooks(signal),
    refetchOnWindowFocus: true,
  })
}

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
