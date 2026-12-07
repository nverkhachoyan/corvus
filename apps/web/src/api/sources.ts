import { queryKeys } from '@corvus/client/query-keys'
import type {
  AddSourceRequest,
  UpdateSourceRequest,
  UploadSourceRequest,
  WebsiteSourceRequest,
} from '@corvus/shared/sources'
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import {
  addSource,
  importWebsite,
  reindexSource,
  removeSource,
  updateSource,
  uploadSource,
} from './client.ts'

/** A source came or went: the status, and the notebook home's overview and rows (M20). */
export function invalidateSourceViews(queryClient: QueryClient): void {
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

/** A website imported as a book: fetched, converted and split on the server. */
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

/** Turns the agent's edits to a git or folder source on or off. */
export function useUpdateSource() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateSourceRequest }) => updateSource(id, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
    },
  })
}
