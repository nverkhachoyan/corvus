import { savedArtifacts } from '@corvus/client/artifacts'
import { queryKeys } from '@corvus/client/query-keys'
import { IDLE_TURN_STATE, turnEvents, turnReducer } from '@corvus/client/turn'
import type {
  MessageDto,
  ReadingContext,
  ReviewContext,
  ThreadDetailDto,
  ThreadDto,
  TurnStreamEvent,
} from '@corvus/shared/chat'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { HttpError } from '../../api/http.ts'
import { refreshStudyLog } from '../../api/studyLog.ts'
import {
  attachTurn,
  cancelTurn,
  createThread,
  deleteThread,
  getThread,
  removeThreadMessage,
  seedThreadDetail,
  setThreadRunning,
  streamTurn,
  upsertThreadMessage,
} from '../../api/threads.ts'
import { navigate, useNotebookId } from '../../state/route.ts'
import { loggedEntries } from '../studyLog/studyLog.logic.ts'

export type TurnSendOptions = {
  provider: string | null
  model: string
  effort: string
  fastMode: boolean
  reading?: ReadingContext | null
  review?: ReviewContext | null
  retry?: boolean
}

// Stop pressed before the server opened the turn waits this long for it to open, then gives up.
const STOP_WAIT_MS = 10_000

function abortController(ref: { current: AbortController | null }): void {
  const controller = ref.current
  ref.current = null
  controller?.abort()
}

// Stop pressed while the new chat was still being created: the question never reached the server.
class StoppedBeforeSend extends Error {
  constructor() {
    super('You stopped it before it was sent.')
    this.name = 'StoppedBeforeSend'
  }
}

export function useTurn(
  threadId: string | null,
  options?: {
    onSendStart?: () => void
    onThreadCreated?: (threadId: string) => void
    /** The server refused a question before storing it, so the caller can put it back. */
    onUnsent?: (threadId: string | null, text: string, error: string) => void
  },
) {
  const queryClient = useQueryClient()
  const notebookId = useNotebookId()
  const [state, dispatch] = useReducer(turnReducer, IDLE_TURN_STATE)
  const [pendingMessages, setPendingMessages] = useState<MessageDto[]>([])

  // Aborting this controller detaches the SSE stream without cancelling the server turn.
  const streamAbortRef = useRef<AbortController | null>(null)
  const turnThreadIdRef = useRef<string | null>(null)
  // The stream whose turn the server has registered, so a cancel can reach it.
  const openedRef = useRef<AbortController | null>(null)
  const pendingStopRef = useRef<{
    controller: AbortController
    threadId: string
    timer: ReturnType<typeof setTimeout>
  } | null>(null)
  const onSendStartRef = useRef(options?.onSendStart)
  onSendStartRef.current = options?.onSendStart
  const onThreadCreatedRef = useRef(options?.onThreadCreated)
  onThreadCreatedRef.current = options?.onThreadCreated
  const onUnsentRef = useRef(options?.onUnsent)
  onUnsentRef.current = options?.onUnsent

  const detach = useCallback(() => {
    const prevTurnThreadId = turnThreadIdRef.current
    if (streamAbortRef.current !== null) {
      abortController(streamAbortRef)
      if (prevTurnThreadId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.thread(prevTurnThreadId) })
      }
    }
    turnThreadIdRef.current = null
    dispatch({ type: 'reset' })
    setPendingMessages([])
  }, [queryClient])

  useEffect(() => {
    // Switching into the thread we just created keeps the active stream intact.
    if (
      threadId !== null &&
      streamAbortRef.current !== null &&
      turnThreadIdRef.current === threadId
    ) {
      return
    }
    detach()
  }, [threadId, detach])

  useEffect(() => {
    return () => abortController(streamAbortRef)
  }, [])

  // Refresh the library (and any regenerated artifact open in Review) as soon as a running turn
  // saves something, not only when it ends.
  const liveSavedIds = savedArtifacts(turnEvents(state))
    .map((a) => a.id)
    .join(',')
  useEffect(() => {
    if (!liveSavedIds) return
    void queryClient.invalidateQueries({ queryKey: queryKeys.artifactLists })
    void queryClient.invalidateQueries({ queryKey: queryKeys.dueQueues })
    for (const id of liveSavedIds.split(',')) {
      if (id) void queryClient.invalidateQueries({ queryKey: queryKeys.artifact(id) })
    }
  }, [liveSavedIds, queryClient])

  const liveLogged = loggedEntries(turnEvents(state))
    .map((e) => `${e.id}:${e.action}:${e.title}`)
    .join('|')
  useEffect(() => {
    if (liveLogged) refreshStudyLog(queryClient)
  }, [liveLogged, queryClient])

  const clearPendingStop = useCallback((controller: AbortController) => {
    const pending = pendingStopRef.current
    if (pending?.controller !== controller) return null
    clearTimeout(pending.timer)
    pendingStopRef.current = null
    return pending
  }, [])

  // The server answers a cancel for a turn it hasn't registered yet with `cancelled: false`, and
  // may still start it, so aborting then could leave the turn running or lose the question.
  const requestStop = useCallback(
    (controller: AbortController, target: string) => {
      const wasOpen = openedRef.current === controller
      cancelTurn(target)
        .then((result) => {
          if (result.cancelled || streamAbortRef.current !== controller) return
          if (wasOpen) {
            controller.abort()
          } else if (openedRef.current === controller) {
            requestStop(controller, target)
          } else if (pendingStopRef.current?.controller !== controller) {
            pendingStopRef.current = {
              controller,
              threadId: target,
              timer: setTimeout(() => {
                if (clearPendingStop(controller)) controller.abort()
              }, STOP_WAIT_MS),
            }
          }
        })
        .catch(() => {
          if (streamAbortRef.current === controller) controller.abort()
        })
    },
    [clearPendingStop],
  )

  const markOpened = useCallback(
    (controller: AbortController) => {
      if (streamAbortRef.current !== controller) return
      openedRef.current = controller
      const pending = clearPendingStop(controller)
      if (pending) requestStop(controller, pending.threadId)
    },
    [clearPendingStop, requestStop],
  )

  const consumeTurn = useCallback(
    async (
      controller: AbortController,
      read: (onEvent: (event: TurnStreamEvent) => void, signal: AbortSignal) => Promise<void>,
      optimisticId: number | null,
      refused?: (error: string) => boolean,
    ) => {
      const isCurrent = () => streamAbortRef.current === controller

      try {
        await read((streamEvent) => {
          if (!isCurrent()) return
          if (streamEvent.type === 'user_message') {
            const targetId = turnThreadIdRef.current
            if (targetId) {
              upsertThreadMessage(queryClient, targetId, streamEvent.message, optimisticId)
            } else {
              setPendingMessages((prev) => {
                if (optimisticId !== null && prev.some((m) => m.id === optimisticId)) {
                  return prev.map((m) => (m.id === optimisticId ? streamEvent.message : m))
                }
                if (prev.some((m) => m.id === streamEvent.message.id)) return prev
                return [...prev, streamEvent.message]
              })
            }
            return
          }

          if (streamEvent.type === 'assistant_message') {
            const targetId = turnThreadIdRef.current
            if (targetId) {
              upsertThreadMessage(queryClient, targetId, streamEvent.message)
            }
          }

          dispatch({ type: 'stream', event: streamEvent })
        }, controller.signal)

        if (isCurrent()) {
          dispatch({ type: 'stream_end' })
        }
      } catch (err: unknown) {
        // An HTTP error means the server never started the turn (or was never reached).
        if (
          (err instanceof HttpError || err instanceof StoppedBeforeSend) &&
          refused?.(err.message)
        ) {
          if (isCurrent()) dispatch({ type: 'reset' })
          return
        }
        if (!isCurrent()) return
        if (err instanceof DOMException && err.name === 'AbortError') {
          dispatch({ type: 'abort' })
        } else {
          const message = err instanceof Error ? err.message : 'Request failed'
          dispatch({ type: 'fail', error: message })
        }
      } finally {
        const finishedThreadId = turnThreadIdRef.current
        clearPendingStop(controller)
        if (openedRef.current === controller) openedRef.current = null
        if (isCurrent()) {
          streamAbortRef.current = null
          if (finishedThreadId) {
            setThreadRunning(queryClient, finishedThreadId, false)
            void queryClient.invalidateQueries({ queryKey: queryKeys.thread(finishedThreadId) })
          }
        }
        void queryClient.invalidateQueries({ queryKey: queryKeys.threadLists })
        void queryClient.invalidateQueries({ queryKey: queryKeys.statuses })
        void queryClient.invalidateQueries({ queryKey: queryKeys.artifactLists })
        void queryClient.invalidateQueries({ queryKey: queryKeys.dueQueues })
        void queryClient.invalidateQueries({ queryKey: queryKeys.recallLists })
        void queryClient.invalidateQueries({ queryKey: queryKeys.warmupLists })
        void queryClient.invalidateQueries({ queryKey: queryKeys.termLists })
        void queryClient.invalidateQueries({ queryKey: queryKeys.planLists })
      }
    },
    [queryClient, clearPendingStop],
  )

  const attach = useCallback(
    (target: string) => {
      if (streamAbortRef.current) return
      const controller = new AbortController()
      streamAbortRef.current = controller
      turnThreadIdRef.current = target
      openedRef.current = controller
      dispatch({ type: 'start' })
      void consumeTurn(
        controller,
        async (onEvent, signal) => {
          try {
            await attachTurn(target, onEvent, signal)
          } catch (err: unknown) {
            if (!(err instanceof HttpError && err.status === 404)) throw err
            // It finished between loading the thread and attaching: show the stored result.
            const fresh = await getThread(target, signal)
            if (streamAbortRef.current === controller) {
              queryClient.setQueryData<ThreadDetailDto>(queryKeys.thread(target), fresh)
            }
          }
        },
        null,
      )
    },
    [consumeTurn, queryClient],
  )

  const send = useCallback(
    async (text: string, sendOptions: TurnSendOptions) => {
      if (streamAbortRef.current) return

      const controller = new AbortController()
      streamAbortRef.current = controller
      turnThreadIdRef.current = threadId

      let activeThreadId = threadId
      const optimisticId = -Date.now()
      const optimisticUserMessage: MessageDto = {
        id: optimisticId,
        threadId: activeThreadId ?? 'pending',
        role: 'user',
        content: text,
        events: [],
        model: null,
        effort: sendOptions.effort === 'default' ? null : sendOptions.effort,
        fastMode: sendOptions.fastMode,
        createdAt: new Date().toISOString(),
      }

      // A retry's question is already in the thread.
      const retry = Boolean(sendOptions.retry) && activeThreadId !== null
      if (activeThreadId !== null) {
        setThreadRunning(queryClient, activeThreadId, true)
        if (!retry) upsertThreadMessage(queryClient, activeThreadId, optimisticUserMessage)
      } else {
        setPendingMessages((prev) => [...prev, optimisticUserMessage])
      }
      dispatch({ type: 'start' })
      onSendStartRef.current?.()

      let accepted = false
      await consumeTurn(
        controller,
        async (onEvent, signal) => {
          const accept = (event: TurnStreamEvent) => {
            onEvent(event)
            if (event.type === 'user_message') {
              accepted = true
              markOpened(controller)
            }
          }
          if (activeThreadId === null) {
            const created = await createThread(
              notebookId,
              sendOptions.provider
                ? {
                    provider: sendOptions.provider,
                    model: sendOptions.model,
                    effort: sendOptions.effort,
                    fastMode: sendOptions.fastMode,
                  }
                : {
                    model: sendOptions.model,
                    effort: sendOptions.effort,
                    fastMode: sendOptions.fastMode,
                  },
            )
            if (signal.aborted) {
              // Best effort: an empty chat left behind is harmless, the lost question isn't.
              await deleteThread(created.id).catch(() => {})
              throw new StoppedBeforeSend()
            }
            activeThreadId = created.id
            turnThreadIdRef.current = created.id
            // Seed the cache entry before navigating so the new thread renders with no loading flash.
            seedThreadDetail(queryClient, { ...created, running: true }, [
              { ...optimisticUserMessage, threadId: created.id },
            ])
            setPendingMessages([])
            queryClient.setQueryData<ThreadDto[]>(queryKeys.threads(notebookId), (prev) => [
              created,
              ...(prev ?? []).filter((t) => t.id !== created.id),
            ])
            const onCreated = onThreadCreatedRef.current
            if (onCreated) onCreated(created.id)
            else void navigate({ view: 'chat', threadId: created.id }, { replace: true })
          }
          await streamTurn(
            activeThreadId,
            {
              text,
              ...(sendOptions.provider ? { provider: sendOptions.provider } : {}),
              model: sendOptions.model,
              effort: sendOptions.effort,
              fastMode: sendOptions.fastMode,
              ...(retry ? { retry: true } : {}),
              ...(sendOptions.reading ? { reading: sendOptions.reading } : {}),
              ...(sendOptions.review ? { review: sendOptions.review } : {}),
            },
            accept,
            signal,
          )
        },
        retry ? null : optimisticId,
        (error) => {
          if (retry || accepted) return false
          if (activeThreadId !== null)
            removeThreadMessage(queryClient, activeThreadId, optimisticId)
          setPendingMessages((prev) => prev.filter((m) => m.id !== optimisticId))
          onUnsentRef.current?.(activeThreadId, text, error)
          return true
        },
      )
    },
    [threadId, notebookId, consumeTurn, markOpened, queryClient],
  )

  const stop = useCallback(() => {
    const controller = streamAbortRef.current
    const target = turnThreadIdRef.current
    if (!controller) return
    if (target === null) {
      // The thread is still being created; nothing is running on the server yet.
      controller.abort()
      return
    }
    // The server ends the stream with an interrupted `done` once the turn stops.
    requestStop(controller, target)
  }, [requestStop])

  const isBusy = useCallback(() => streamAbortRef.current !== null, [])
  const isStreamingFor = useCallback(
    (id: string | null) =>
      id !== null && streamAbortRef.current !== null && turnThreadIdRef.current === id,
    [],
  )

  return {
    state,
    pendingMessages,
    send,
    attach,
    stop,
    detach,
    isBusy,
    isStreamingFor,
  }
}
