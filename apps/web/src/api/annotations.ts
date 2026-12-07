import { queryKeys } from '@corvus/client/query-keys'
import type { CreateAnnotationRequest, UpdateAnnotationRequest } from '@corvus/shared/books'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import {
  type AnnotationQuery,
  createAnnotation,
  deleteAnnotation,
  listAnnotations,
  listTags,
  updateAnnotation,
} from './client.ts'

/** The learner's tags and notes on book blocks (M16), filtered by book, chapter or tag. */
export function useAnnotations(query: AnnotationQuery, enabled = true) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.annotations(notebookId, query),
    queryFn: ({ signal }) => listAnnotations(notebookId, query, signal),
    enabled: enabled && notebookId !== '',
    staleTime: 30_000,
  })
}

/** Every tag in use in the notebook, most used first. */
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
