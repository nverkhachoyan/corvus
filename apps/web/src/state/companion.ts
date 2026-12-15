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

type CompanionState = {
  tab: CompanionTab
  thread: CompanionThreadState
  review: ReviewContext | null
  setTab: (tab: CompanionTab) => void
  pickThread: (threadId: string | null) => void
  visitChat: (threadId: string | null) => void
  enter: () => void
  setReview: (review: ReviewContext | null) => void
  notesTag: string | null
  setNotesTag: (tag: string | null) => void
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

export function useCompanionThread(): string | null {
  return useCompanionStore((s) => companionThread(s.thread))
}

// Runs before paint so entering Reader/Review from Chat never flashes the previous tab.
export function useCompanionFollow(route: Route): void {
  const threadId = route.view === 'chat' ? route.threadId : null
  useLayoutEffect(() => {
    const store = useCompanionStore.getState()
    if (route.view === 'chat') store.visitChat(threadId)
    else if (route.view === 'book' || route.view === 'review' || route.view === 'due') store.enter()
  }, [route.view, threadId])
}

export function usePublishReview(review: ReviewContext | null): void {
  const artifactId = review?.artifactId ?? null
  const item = review?.item
  const answer = review?.answer
  const revealed = review?.revealed
  const typed = review?.typed
  const choicesHidden = review?.choicesHidden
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
      ...(typed === undefined ? {} : { typed }),
      ...(choicesHidden === undefined ? {} : { choicesHidden }),
    })
  }, [artifactId, item, answer, revealed, typed, choicesHidden])
  useEffect(() => () => useCompanionStore.getState().setReview(null), [])
}

export function resetCompanionStore(): void {
  useCompanionStore.setState(INITIAL)
}
