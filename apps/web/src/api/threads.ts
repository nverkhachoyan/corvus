import { queryKeys } from '@corvus/client/query-keys'
import type {
  CreateThreadRequest,
  MessageDto,
  ThreadDetailDto,
  ThreadDto,
  TurnRequest,
  TurnStreamEvent,
  UpdateThreadRequest,
} from '@corvus/shared/chat'
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNotebookId } from '../state/route.ts'
import { apiFetch, inNotebook, readTurnStream, requestJson, requestVoid } from './http.ts'

const THREADS_POLL_MS = 3_000

function listThreads(notebookId: string, signal?: AbortSignal): Promise<ThreadDto[]> {
  return requestJson<ThreadDto[]>(inNotebook(notebookId, '/threads'), { signal })
}

export function createThread(
  notebookId: string,
  body: CreateThreadRequest = {},
): Promise<ThreadDto> {
  return requestJson<ThreadDto>(inNotebook(notebookId, '/threads'), {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function getThread(id: string, signal?: AbortSignal): Promise<ThreadDetailDto> {
  return requestJson<ThreadDetailDto>(`/api/threads/${encodeURIComponent(id)}`, { signal })
}

function updateThread(id: string, body: UpdateThreadRequest): Promise<ThreadDto> {
  return requestJson<ThreadDto>(`/api/threads/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
}

export function deleteThread(id: string): Promise<void> {
  return requestVoid(`/api/threads/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

function deviceTimeZone(): string | undefined {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined
}

export async function streamTurn(
  threadId: string,
  body: TurnRequest,
  onEvent: (event: TurnStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetch(`/api/threads/${encodeURIComponent(threadId)}/turn`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ ...body, timeZone: deviceTimeZone() }),
    signal,
  })
  await readTurnStream(response, onEvent)
}

// Replays events from an already-running turn; aborting `signal` detaches without cancelling it.
export async function attachTurn(
  threadId: string,
  onEvent: (event: TurnStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiFetch(`/api/threads/${encodeURIComponent(threadId)}/turn`, {
    headers: { Accept: 'text/event-stream' },
    signal,
  })
  await readTurnStream(response, onEvent)
}

export function cancelTurn(threadId: string): Promise<{ cancelled: boolean }> {
  return requestJson<{ cancelled: boolean }>(
    `/api/threads/${encodeURIComponent(threadId)}/cancel`,
    { method: 'POST' },
  )
}

export function useThreads() {
  const notebookId = useNotebookId()
  return useQuery({
    queryKey: queryKeys.threads(notebookId),
    queryFn: ({ signal }) => listThreads(notebookId, signal),
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      query.state.data?.some((t) => t.running) ? THREADS_POLL_MS : false,
  })
}

export function useThreadDetail(id: string | null) {
  return useQuery({
    queryKey: queryKeys.thread(id ?? ''),
    queryFn: ({ signal }) => getThread(id ?? '', signal),
    enabled: id !== null,
    staleTime: Number.POSITIVE_INFINITY,
  })
}

export function seedThreadDetail(
  queryClient: QueryClient,
  thread: ThreadDto,
  messages: MessageDto[],
): void {
  queryClient.setQueryData<ThreadDetailDto>(queryKeys.thread(thread.id), { thread, messages })
}

export function setThreadRunning(
  queryClient: QueryClient,
  threadId: string,
  running: boolean,
): void {
  queryClient.setQueryData<ThreadDetailDto>(queryKeys.thread(threadId), (prev) =>
    prev ? { ...prev, thread: { ...prev.thread, running } } : prev,
  )
  // The list too, so the switcher's dot shows a chat left running (and polling starts).
  queryClient.setQueriesData<ThreadDto[]>({ queryKey: queryKeys.threadLists }, (prev) =>
    prev?.map((t) => (t.id === threadId ? { ...t, running } : t)),
  )
}

export function upsertThreadMessage(
  queryClient: QueryClient,
  threadId: string,
  message: MessageDto,
  replaceId: number | null = null,
): void {
  queryClient.setQueryData<ThreadDetailDto>(queryKeys.thread(threadId), (prev) => {
    if (!prev) return prev
    const messages = prev.messages
    if (replaceId !== null && messages.some((m) => m.id === replaceId)) {
      return {
        ...prev,
        messages: messages.map((m) => (m.id === replaceId ? message : m)),
      }
    }
    if (messages.some((m) => m.id === message.id)) return prev
    return {
      ...prev,
      messages: [...messages, message],
    }
  })
}

export function removeThreadMessage(
  queryClient: QueryClient,
  threadId: string,
  messageId: number,
): void {
  queryClient.setQueryData<ThreadDetailDto>(queryKeys.thread(threadId), (prev) =>
    prev?.messages.some((m) => m.id === messageId)
      ? { ...prev, messages: prev.messages.filter((m) => m.id !== messageId) }
      : prev,
  )
}

export function useRenameThread() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => updateThread(id, { title }),
    onMutate: async ({ id, title }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.threadLists })
      queryClient.setQueriesData<ThreadDto[]>({ queryKey: queryKeys.threadLists }, (prev) =>
        prev?.map((t) => (t.id === id ? { ...t, title } : t)),
      )
    },
    onSuccess: (updated) => {
      queryClient.setQueriesData<ThreadDto[]>({ queryKey: queryKeys.threadLists }, (prev) =>
        prev?.map((t) => (t.id === updated.id ? updated : t)),
      )
      queryClient.setQueryData<ThreadDetailDto>(queryKeys.thread(updated.id), (prev) =>
        prev ? { ...prev, thread: updated } : prev,
      )
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.threadLists })
    },
  })
}

export function useDeleteThread() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteThread(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.threadLists })
      queryClient.setQueriesData<ThreadDto[]>({ queryKey: queryKeys.threadLists }, (prev) =>
        prev?.filter((t) => t.id !== id),
      )
    },
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.thread(id) })
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.threadLists })
    },
  })
}
