import { queryKeys } from '@corvus/client/query-keys'
import type {
  CreateStudyLogRequest,
  StudyLogEntryDto,
  StudyLogQuery,
  UndoStudyLogResponse,
  UpdateStudyLogRequest,
} from '@corvus/shared/study-log'
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { inNotebook, requestJson, requestVoid } from './http.ts'

function listStudyLog(
  notebookId: string,
  query: StudyLogQuery,
  signal?: AbortSignal,
): Promise<StudyLogEntryDto[]> {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '' && value !== false) qs.set(key, String(value))
  }
  return requestJson<StudyLogEntryDto[]>(inNotebook(notebookId, `/study-log?${qs.toString()}`), {
    signal,
  })
}

function createStudyLogEntry(
  notebookId: string,
  body: CreateStudyLogRequest,
): Promise<StudyLogEntryDto> {
  return requestJson<StudyLogEntryDto>(inNotebook(notebookId, '/study-log'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

function updateStudyLogEntry(id: string, body: UpdateStudyLogRequest): Promise<StudyLogEntryDto> {
  return requestJson<StudyLogEntryDto>(`/api/study-log/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

function deleteStudyLogEntry(id: string): Promise<void> {
  return requestVoid(`/api/study-log/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

function undoStudyLogEntry(id: string): Promise<UndoStudyLogResponse> {
  return requestJson<UndoStudyLogResponse>(`/api/study-log/${encodeURIComponent(id)}/undo`, {
    method: 'POST',
  })
}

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
