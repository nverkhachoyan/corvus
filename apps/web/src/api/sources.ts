import { queryKeys } from '@corvus/client/query-keys'
import type {
  AddSourceRequest,
  CloneSourceRequest,
  IndexResultDto,
  PullResultDto,
  SourceDto,
  UpdateSourceRequest,
  UploadSourceRequest,
  WebsiteSourceRequest,
  WebsiteSourceResult,
} from '@corvus/shared/sources'
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson, requestVoid } from './http.ts'

function addSource(notebookId: string, body: AddSourceRequest): Promise<SourceDto> {
  return requestJson<SourceDto>(inNotebook(notebookId, '/sources'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function cloneSource(notebookId: string, body: CloneSourceRequest): Promise<SourceDto> {
  return requestJson<SourceDto>(inNotebook(notebookId, '/sources/clone'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function pullSource(id: string): Promise<PullResultDto> {
  return requestJson<PullResultDto>(`/api/sources/${encodeURIComponent(id)}/pull`, {
    method: 'POST',
  })
}

function uploadSource(notebookId: string, body: UploadSourceRequest): Promise<SourceDto> {
  return requestJson<SourceDto>(inNotebook(notebookId, '/sources/upload'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function importWebsite(
  notebookId: string,
  body: WebsiteSourceRequest,
): Promise<WebsiteSourceResult> {
  return requestJson<WebsiteSourceResult>(inNotebook(notebookId, '/sources/website'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function reindexSource(id: string): Promise<IndexResultDto> {
  return requestJson<IndexResultDto>(`/api/sources/${encodeURIComponent(id)}/index`, {
    method: 'POST',
  })
}

function updateSource(id: string, body: UpdateSourceRequest): Promise<SourceDto> {
  return requestJson<SourceDto>(`/api/sources/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

function removeSource(id: string): Promise<void> {
  return requestVoid(`/api/sources/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

function invalidateSourceViews(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
  void queryClient.invalidateQueries({ queryKey: queryKeys.overviews })
  void queryClient.invalidateQueries({ queryKey: queryKeys.homes })
  void queryClient.invalidateQueries({ queryKey: queryKeys.notebookFileLists })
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

export function useCloneSource() {
  const queryClient = useQueryClient()
  const notebookId = useNotebookId()
  return useMutation({
    mutationFn: (body: CloneSourceRequest) => cloneSource(notebookId, body),
    onSuccess: () => {
      invalidateSourceViews(queryClient)
    },
  })
}

export function usePullSource() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => pullSource(id),
    onSettled: () => {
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

export function useImportWebsite() {
  const queryClient = useQueryClient()
  const notebookId = useNotebookId()
  return useMutation({
    mutationFn: (body: WebsiteSourceRequest) => importWebsite(notebookId, body),
    onSuccess: (result) => {
      invalidateSourceViews(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['books', notebookId, result.source.id] })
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

export function useUpdateSource() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateSourceRequest }) => updateSource(id, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
    },
  })
}
