import { queryKeys } from '@corvus/client/query-keys'
import type {
  CreateStudyLogRequest,
  StudyLogQuery,
  UpdateStudyLogRequest,
} from '@corvus/shared/study-log'
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import {
  createStudyLogEntry,
  deleteStudyLogEntry,
  listStudyLog,
  undoStudyLogEntry,
  updateStudyLogEntry,
} from './client.ts'

export function useStudyLog(query: StudyLogQuery = {}, enabled = true) {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.studyLog(notebookId, query),
    queryFn: ({ signal }) => listStudyLog(notebookId, query, signal),
    enabled: enabled && notebookId !== '',
    staleTime: 30_000,
  })
}

export function refreshStudyLog(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.studyLogLists })
  void queryClient.invalidateQueries({ queryKey: queryKeys.homes })
}

function useRefresh() {
  const queryClient = useQueryClient()
  return () => refreshStudyLog(queryClient)
}

export function useCreateStudyLogEntry() {
  const notebookId = useNotebookId()
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (body: CreateStudyLogRequest) => createStudyLogEntry(notebookId, body),
    onSettled: refresh,
  })
}

export function useUpdateStudyLogEntry() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: UpdateStudyLogRequest }) =>
      updateStudyLogEntry(id, body),
    onSettled: refresh,
  })
}

export function useDeleteStudyLogEntry() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (id: string) => deleteStudyLogEntry(id), onSettled: refresh })
}

export function useUndoStudyLogEntry() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (id: string) => undoStudyLogEntry(id), onSettled: refresh })
}
