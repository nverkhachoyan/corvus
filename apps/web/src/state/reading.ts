import { create } from 'zustand'
import { readStored, writeStored } from '../lib/storage.ts'

export const READING_MODE_STORAGE_KEY = 'corvus.readingMode'

/**
 * How the Reader shows a book's chapter: a contents page and one section at a time, or the
 * whole chapter on one page. A per-browser choice, so a phone and a laptop can differ.
 */
export type ReadingMode = 'sections' | 'chapter'

function readMode(): ReadingMode {
  return readStored(READING_MODE_STORAGE_KEY) === 'chapter' ? 'chapter' : 'sections'
}

type ReadingState = {
  mode: ReadingMode
  setMode: (mode: ReadingMode) => void
}

export const useReadingStore = create<ReadingState>()((set) => ({
  mode: readMode(),
  setMode: (mode) => {
    set({ mode })
    writeStored(READING_MODE_STORAGE_KEY, mode)
  },
}))

export function resetReadingStore(): void {
  pendingPlace = null
  useReadingStore.setState({ mode: readMode() })
}

/** Where the page that opens next should start: a block, or its top. */
export type ReadingPlace = { block: string } | 'top'

/**
 * The place the reader was at when they switched modes, for the page that opens next: in that
 * mode, and on that section file in section mode (null for the chapter page).
 */
let pendingPlace: { mode: ReadingMode; file: string | null; place: ReadingPlace } | null = null

/** Switches how chapters show, keeping the reader's place for the page that opens next. */
export function switchReadingMode(
  mode: ReadingMode,
  place: ReadingPlace | null,
  file: string | null = null,
): void {
  pendingPlace = place ? { mode, file, place } : null
  useReadingStore.getState().setMode(mode)
}

/** Takes the place a mode switch left for this page, once. */
export function takePendingPlace(mode: ReadingMode, file: string | null): ReadingPlace | null {
  if (!pendingPlace || pendingPlace.mode !== mode || pendingPlace.file !== file) return null
  const { place } = pendingPlace
  pendingPlace = null
  return place
}
