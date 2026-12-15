import { create } from 'zustand'
import { isPanelDrawerViewport } from '../app/breakpoints.ts'
import { useCompanionStore } from './companion.ts'
import { useLayoutStore } from './layout.ts'
import { getRoute, navigate } from './route.ts'

type ChatContextKind = 'passage' | 'file' | 'section' | 'source' | 'tag' | 'tool' | 'explorer'

export type ChatContext = {
  ref: string
  label: string
  quote: string | null
  kind?: ChatContextKind
}

type ChatDraft = { id: number; text: string; send: boolean; context: ChatContext[] }

let nextDraftId = 1

type DraftState = {
  draft: ChatDraft | null
  consume: () => void
}

export const useDraftStore = create<DraftState>()((set) => ({
  draft: null,
  consume: () => set({ draft: null }),
}))

export function sendToChat(
  text: string,
  options: { send: boolean; context?: readonly ChatContext[] },
): void {
  useDraftStore.setState({
    draft: { id: nextDraftId++, text, send: options.send, context: [...(options.context ?? [])] },
  })
  const layout = useLayoutStore.getState()
  const view = getRoute().view
  if (view === 'book' || view === 'review' || view === 'due') {
    useCompanionStore.getState().setTab('chat')
    layout.showPanel(true)
    return
  }
  if (view !== 'chat') {
    void navigate({ view: 'chat', threadId: null })
  }
  if (isPanelDrawerViewport()) {
    layout.showPanel(false)
  }
}

export function resetDraftStore(): void {
  useDraftStore.setState({ draft: null })
}
