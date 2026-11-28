import { create } from 'zustand'
import { isPanelDrawerViewport } from '../app/breakpoints.ts'
import { useLayoutStore } from './layout.ts'
import { getRoute, navigate } from './route.ts'

export type ChatDraft = { id: number; text: string; send: boolean }

let nextDraftId = 1

type DraftState = {
  draft: ChatDraft | null
  consume: () => void
}

export const useDraftStore = create<DraftState>()((set) => ({
  draft: null,
  consume: () => set({ draft: null }),
}))

/**
 * Hands text to the chat: the open chat when there is one, otherwise a new chat.
 * `send: true` sends it at once; `send: false` fills the composer for editing.
 */
export function sendToChat(text: string, options: { send: boolean }): void {
  useDraftStore.setState({
    draft: { id: nextDraftId++, text, send: options.send },
  })
  if (getRoute().view !== 'chat') {
    navigate({ view: 'chat', threadId: null })
  }
  if (isPanelDrawerViewport()) {
    useLayoutStore.getState().showPanel(false)
  }
}

export function resetDraftStore(): void {
  useDraftStore.setState({ draft: null })
}
