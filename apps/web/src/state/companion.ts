import type { ReviewContext } from '@corvus/shared/chat'
import { useEffect, useLayoutEffect } from 'react'
import { create } from 'zustand'
import {
  type CompanionTab,
  type CompanionThreadState,
  companionThread,
  enterCompanion,
  INITIAL_COMPANION_THREAD,
  pickInPanel,
  visitChat,
} from '../features/reader/companion.logic.ts'

import type { Route } from './route.ts'

export type { CompanionTab } from '../features/reader/companion.logic.ts'

/**
 * The companion beside the Reader and Review (M18): which tab shows, which chat it keeps (the
 * thread you were in in the Chat view, unless you picked one in the panel since; see
 * `companion.logic.ts`), and what Review has on screen, sent with its turns.
 */
type CompanionState = {
  tab: CompanionTab
  thread: CompanionThreadState
  /** The quiz or deck open in Review and the question or card on screen; null elsewhere. */
  review: ReviewContext | null
  setTab: (tab: CompanionTab) => void
  /** A chat picked, started or created in the panel. */
  pickThread: (threadId: string | null) => void
  /** The Chat view shows this thread. */
  visitChat: (threadId: string | null) => void
  /** The Reader or Review opened, with the companion beside it. */
  enter: () => void
  setReview: (review: ReviewContext | null) => void
  /** The tag the Notes tab filters by; null shows every note. */
  notesTag: string | null
  setNotesTag: (tag: string | null) => void
  /** Shows the Notes tab filtered to `tag` next time the Reader opens (the notebook home, M20). */
  openNotes: (tag: string) => void
}

const INITIAL = {
  tab: 'chat' as CompanionTab,
  thread: INITIAL_COMPANION_THREAD,
  review: null as ReviewContext | null,
  notesTag: null as string | null,
}

export const useCompanionStore = create<CompanionState>()((set) => ({
  ...INITIAL,
  setTab: (tab) => set({ tab }),
  pickThread: (threadId) => set((s) => ({ thread: pickInPanel(s.thread, threadId) })),
  visitChat: (threadId) => set((s) => ({ thread: visitChat(s.thread, threadId) })),
  enter: () =>
    set((s) => {
      const next = enterCompanion(s.thread, s.tab)
      return next.state === s.thread ? s : { thread: next.state, tab: next.tab }
    }),
  setReview: (review) => set({ review }),
  setNotesTag: (notesTag) => set({ notesTag }),
  // Not coming "from chat" keeps entering the Reader from switching the tab back to Chat.
  openNotes: (tag) =>
    set((s) => ({ tab: 'notes', notesTag: tag, thread: { ...s.thread, fromChat: false } })),
}))

/** The chat the companion shows. */
export function useCompanionThread(): string | null {
  return useCompanionStore((s) => companionThread(s.thread))
}

/**
 * Lets the companion follow the route: the Chat view's thread becomes the companion's, and the
 * Reader or Review opened from it shows the Chat tab. Runs before paint, so the panel never shows
 * the old tab first.
 */
export function useCompanionFollow(route: Route): void {
  const threadId = route.view === 'chat' ? route.threadId : null
  useLayoutEffect(() => {
    const store = useCompanionStore.getState()
    if (route.view === 'chat') store.visitChat(threadId)
    else if (route.view === 'book' || route.view === 'review' || route.view === 'due') store.enter()
  }, [route.view, threadId])
}

/** Review tells the companion what is on screen while it's open, so its turns can carry it. */
export function usePublishReview(review: ReviewContext | null): void {
  const artifactId = review?.artifactId ?? null
  const item = review?.item
  const answer = review?.answer
  const revealed = review?.revealed
  useEffect(() => {
    if (artifactId === null) {
      useCompanionStore.getState().setReview(null)
      return
    }
    useCompanionStore.getState().setReview({
      artifactId,
      ...(item === undefined ? {} : { item }),
      ...(answer === undefined ? {} : { answer }),
      ...(revealed === undefined ? {} : { revealed }),
    })
  }, [artifactId, item, answer, revealed])
  useEffect(() => () => useCompanionStore.getState().setReview(null), [])
}

export function resetCompanionStore(): void {
  useCompanionStore.setState(INITIAL)
}
