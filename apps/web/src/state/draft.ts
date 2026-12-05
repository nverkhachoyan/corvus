import { create } from 'zustand'
import { isPanelDrawerViewport } from '../app/breakpoints.ts'
import { useCompanionStore } from './companion.ts'
import { useLayoutStore } from './layout.ts'
import { getRoute, navigate } from './route.ts'

export type ChatContextKind = 'passage' | 'file' | 'section' | 'source' | 'tag' | 'tool'

/** A passage, file, source, annotation tag, or tool attached to the next question as a chip. */
export type ChatContext = {
  /** The block, file, source root, tag (`#confused`), or tool name (`render_explorer`). */
  ref: string
  /** What the chip says: `Disks · p. 248 · ¶ b5d20aa`, `load_buf.c`, `#confused`, `Explorer`. */
  label: string
  /** Words selected in it, if any. */
  quote: string | null
  /** Present for non-passage chips so composer and user bubbles can style and serialize them. */
  kind?: ChatContextKind
}

export type ChatDraft = { id: number; text: string; send: boolean; context: ChatContext[] }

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
 * Hands text (and passages) to the chat. In the Reader and Review it goes to the companion's
 * chat, which opens beside them; elsewhere to the open chat, or a new one. `send: true` sends it at
 * once; `send: false` fills the composer for editing.
 */
export function sendToChat(
  text: string,
  options: { send: boolean; context?: readonly ChatContext[] },
): void {
  useDraftStore.setState({
    draft: { id: nextDraftId++, text, send: options.send, context: [...(options.context ?? [])] },
  })
  const layout = useLayoutStore.getState()
  const view = getRoute().view
  if (view === 'book' || view === 'review') {
    useCompanionStore.getState().setTab('chat')
    layout.showPanel(true)
    return
  }
  if (view !== 'chat') {
    navigate({ view: 'chat', threadId: null })
  }
  if (isPanelDrawerViewport()) {
    layout.showPanel(false)
  }
}

export function resetDraftStore(): void {
  useDraftStore.setState({ draft: null })
}
