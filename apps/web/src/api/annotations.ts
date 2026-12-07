import { queryKeys } from '@corvus/client/query-keys'
import type {
  AnnotationDto,
  CreateAnnotationRequest,
  TagCountDto,
  UpdateAnnotationRequest,
} from '@corvus/shared/books'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson, requestVoid } from './http.ts'

type AnnotationQuery = { source?: string; chapter?: string; tag?: string }

function listAnnotations(
  notebookId: string,
  query: AnnotationQuery,
  signal?: AbortSignal,
): Promise<AnnotationDto[]> {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value) qs.set(key, value)
  return requestJson<AnnotationDto[]>(inNotebook(notebookId, `/annotations?${qs.toString()}`), {
    signal,
  })
}

function listTags(notebookId: string, signal?: AbortSignal): Promise<TagCountDto[]> {
  return requestJson<TagCountDto[]>(inNotebook(notebookId, '/annotations/tags'), { signal })
}

function createAnnotation(
  notebookId: string,
  body: CreateAnnotationRequest,
): Promise<AnnotationDto> {
  return requestJson<AnnotationDto>(inNotebook(notebookId, '/annotations'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function updateAnnotation(id: string, body: UpdateAnnotationRequest): Promise<AnnotationDto> {
  return requestJson<AnnotationDto>(`/api/annotations/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

function deleteAnnotation(id: string): Promise<void> {
  return requestVoid(`/api/annotations/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function useAnnotations(query: AnnotationQuery, enabled = true) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.annotations(notebookId, query),
    queryFn: ({ signal }) => listAnnotations(notebookId, query, signal),
    enabled: enabled && notebookId !== '',
    staleTime: 30_000,
  })
}

export function useTags() {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.tags(notebookId),
    queryFn: ({ signal }) => listTags(notebookId, signal),
    enabled: notebookId !== '',
    staleTime: 30_000,
  })
}

function useRefreshAnnotations() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: queryKeys.annotationLists })
}

export function useCreateAnnotation() {
  const notebookId = useNotebookId()
  const refresh = useRefreshAnnotations()
  return useMutation({
    mutationFn: (body: CreateAnnotationRequest) => createAnnotation(notebookId, body),
    onSettled: refresh,
  })
}

export function useUpdateAnnotation() {
  const refresh = useRefreshAnnotations()
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateAnnotationRequest }) =>
      updateAnnotation(id, body),
    onSettled: refresh,
  })
}

export function useDeleteAnnotation() {
  const refresh = useRefreshAnnotations()
  return useMutation({
    mutationFn: (id: string) => deleteAnnotation(id),
    onSettled: refresh,
  })
}
