import { create } from 'zustand'

export type CompanionTab = 'chat' | 'notes' | 'library'

/**
 * The Reader's side panel (M16): which tab shows, and the chat it keeps beside the book. The chat
 * stays the same while you move between sections and chapters, until you start a new one or
 * pick another.
 */
type CompanionState = {
  tab: CompanionTab
  threadId: string | null
  setTab: (tab: CompanionTab) => void
  setThread: (threadId: string | null) => void
}

const INITIAL = { tab: 'chat' as CompanionTab, threadId: null as string | null }

export const useCompanionStore = create<CompanionState>()((set) => ({
  ...INITIAL,
  setTab: (tab) => set({ tab }),
  setThread: (threadId) => set({ threadId }),
}))

export function resetCompanionStore(): void {
  useCompanionStore.setState(INITIAL)
}
