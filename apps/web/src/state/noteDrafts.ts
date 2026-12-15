import { useRef } from 'react'
import { create } from 'zustand'
import {
  type NoteDraft,
  type NoteDraftPlace,
  noteDraftPlace,
  parseNoteDrafts,
} from '../features/reader/annotate.logic.ts'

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

/**
 * Where this book's drafts are, without what they say and without the one being edited, so the
 * rows that only offer "Unsaved note" don't change (and remount the open editor) while typing.
 */
export function useNoteDraftPlaces(
  bookId: string,
  editingKey: string | null,
): Readonly<Record<string, NoteDraftPlace>> {
  const cache = useRef<{ seen: string; places: Readonly<Record<string, NoteDraftPlace>> }>({
    seen: '[]',
    places: {},
  })
  return useNoteDraftsStore((s) => {
    const entries = Object.entries(s.drafts)
      .filter(([key, draft]) => key !== editingKey && draft.bookId === bookId)
      .map(([key, draft]): [string, NoteDraftPlace] => [key, noteDraftPlace(draft)])
      .sort(([a], [b]) => a.localeCompare(b))
    const seen = JSON.stringify(entries)
    if (seen !== cache.current.seen) cache.current = { seen, places: Object.fromEntries(entries) }
    return cache.current.places
  })
}

export function keepNoteDraft(key: string, draft: NoteDraft): void {
  const current = useNoteDraftsStore.getState().drafts
  if (JSON.stringify(current[key]) === JSON.stringify(draft)) return
  const drafts = { ...current, [key]: draft }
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
