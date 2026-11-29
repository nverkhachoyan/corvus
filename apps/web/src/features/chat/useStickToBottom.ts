import { useCallback, useEffect, useRef } from 'react'

const FOLLOW_THRESHOLD_PX = 180

/**
 * Keeps the chat message list pinned to the bottom:
 * - Jumps directly when switching into a loaded thread.
 * - Follows streamed output and new messages while within 180px of the bottom.
 * - Smoothly scrolls (unless reduced motion is enabled) when the user sends a prompt.
 */
export function useStickToBottom(params: {
  threadId: string | null
  loadedThreadId: string | null
  messageCount: number
  streaming: boolean
  liveText: string
  liveEventCount: number
  isStreamingFor: (id: string | null) => boolean
}) {
  const {
    threadId,
    loadedThreadId,
    messageCount,
    streaming,
    liveText,
    liveEventCount,
    isStreamingFor,
  } = params

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const endRef = useRef<HTMLDivElement | null>(null)
  const pendingInitialJumpRef = useRef(false)

  const scrollToBottom = useCallback((force: boolean) => {
    const container = scrollContainerRef.current
    if (!container) return
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    if (force || distanceFromBottom < FOLLOW_THRESHOLD_PX) {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      endRef.current?.scrollIntoView({
        behavior: force && !reducedMotion ? 'smooth' : 'auto',
      })
    }
  }, [])

  // Arm an initial jump whenever we switch to another thread (except a newly created active turn).
  useEffect(() => {
    if (isStreamingFor(threadId) || threadId === null) return
    pendingInitialJumpRef.current = true
  }, [threadId, isStreamingFor])

  // Perform the initial jump as soon as the thread's messages are ready.
  useEffect(() => {
    if (
      threadId === null ||
      loadedThreadId !== threadId ||
      messageCount === 0 ||
      !pendingInitialJumpRef.current
    ) {
      return
    }
    pendingInitialJumpRef.current = false
    endRef.current?.scrollIntoView({ behavior: 'auto' })
  }, [threadId, loadedThreadId, messageCount])

  // Follow updates while near the bottom.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll after streamed text/tools/messages commit
  useEffect(() => {
    if (streaming || liveText.length > 0 || messageCount > 0) {
      scrollToBottom(false)
    }
  }, [streaming, liveText, liveEventCount, messageCount, scrollToBottom])

  const scrollOnSend = useCallback(() => {
    requestAnimationFrame(() => scrollToBottom(true))
  }, [scrollToBottom])

  return { scrollContainerRef, endRef, scrollOnSend }
}
