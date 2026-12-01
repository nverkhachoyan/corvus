import { useCallback, useEffect, useRef } from 'react'

const FOLLOW_THRESHOLD_PX = 180

/**
 * Keeps the chat message list pinned to the bottom:
 * - Jumps directly when switching into a loaded thread.
 * - Follows streamed output and new messages while within 180px of the bottom.
 * - Smoothly scrolls (unless reduced motion is enabled) when the user sends a prompt.
 * - Stays at the bottom when content grows without new text, e.g. an explorer's frame going
 *   from its default height to its content's, if the reader was at the bottom before.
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
  const atBottomRef = useRef(true)
  /** Until then a smooth scroll to the bottom is running, and its scroll events don't count. */
  const seekingUntilRef = useRef(0)

  const scrollToBottom = useCallback((force: boolean) => {
    const container = scrollContainerRef.current
    if (!container) return
    const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight
    if (force || distanceFromBottom < FOLLOW_THRESHOLD_PX) {
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (force) {
        atBottomRef.current = true
        seekingUntilRef.current = performance.now() + 1000
      }
      endRef.current?.scrollIntoView({
        behavior: force && !reducedMotion ? 'smooth' : 'auto',
      })
    }
  }, [])

  // Whether the reader is at the bottom, as of their last scroll (growth doesn't scroll).
  useEffect(() => {
    const container = scrollContainerRef.current
    if (!container) return
    const onScroll = () => {
      if (performance.now() < seekingUntilRef.current) return
      const distance = container.scrollHeight - container.scrollTop - container.clientHeight
      atBottomRef.current = distance < FOLLOW_THRESHOLD_PX
    }
    const onScrollEnd = () => {
      seekingUntilRef.current = 0
      onScroll()
    }
    container.addEventListener('scroll', onScroll, { passive: true })
    container.addEventListener('scrollend', onScrollEnd, { passive: true })
    let lastHeight = container.scrollHeight
    const observer =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            const height = container.scrollHeight
            const grew = height > lastHeight
            lastHeight = height
            if (!grew || !atBottomRef.current) return
            if (performance.now() < seekingUntilRef.current) {
              // A smooth scroll would still land on the old bottom: send it to the new one.
              seekingUntilRef.current = performance.now() + 1000
              endRef.current?.scrollIntoView({ behavior: 'smooth' })
            } else {
              container.scrollTop = height
            }
          })
        : null
    for (const child of container.children) observer?.observe(child)
    return () => {
      container.removeEventListener('scroll', onScroll)
      container.removeEventListener('scrollend', onScrollEnd)
      observer?.disconnect()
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
