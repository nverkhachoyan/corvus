import { create } from 'zustand'
import { type NoteDraft, parseNoteDrafts } from '../features/reader/annotate.logic.ts'

const STORAGE_KEY = 'corvus-note-drafts'

type Drafts = Readonly<Record<string, NoteDraft>>

function readDrafts(): Drafts {
  try {
    return parseNoteDrafts(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}'))
  } catch {
    return {}
  }
}

function writeDrafts(drafts: Drafts): void {
  try {
    if (Object.keys(drafts).length === 0) window.sessionStorage.removeItem(STORAGE_KEY)
    else window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(drafts))
  } catch {
    // Storage is unavailable or full: the draft still lasts while the page is open.
  }
}

/** Unsaved Reader notes, per paragraph, kept for the tab's life so closing an editor loses nothing. */
export const useNoteDraftsStore = create<{ drafts: Drafts }>()(() => ({ drafts: readDrafts() }))

export function keepNoteDraft(key: string, draft: NoteDraft): void {
  const drafts = { ...useNoteDraftsStore.getState().drafts, [key]: draft }
  useNoteDraftsStore.setState({ drafts })
  writeDrafts(drafts)
}

export function dropNoteDraft(key: string): void {
  const current = useNoteDraftsStore.getState().drafts
  if (!(key in current)) return
  const { [key]: _dropped, ...drafts } = current
  useNoteDraftsStore.setState({ drafts })
  writeDrafts(drafts)
}

export function resetNoteDraftsStore(): void {
  useNoteDraftsStore.setState({ drafts: readDrafts() })
}
