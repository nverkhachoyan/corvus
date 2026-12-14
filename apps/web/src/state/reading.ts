import { create } from 'zustand'
import { readStored, writeStored } from '../lib/storage.ts'

const READING_MODE_STORAGE_KEY = 'corvus.readingMode'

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
  pendingRecall = null
  useReadingStore.setState({ mode: readMode() })
}

export type ReadingPlace = { block: string } | 'top'

let pendingPlace: { mode: ReadingMode; file: string | null; place: ReadingPlace } | null = null

export function switchReadingMode(
  mode: ReadingMode,
  place: ReadingPlace | null,
  file: string | null = null,
): void {
  pendingPlace = place ? { mode, file, place } : null
  useReadingStore.getState().setMode(mode)
}

export function takePendingPlace(mode: ReadingMode, file: string | null): ReadingPlace | null {
  if (!pendingPlace || pendingPlace.mode !== mode || pendingPlace.file !== file) return null
  const { place } = pendingPlace
  pendingPlace = null
  return place
}

let pendingRecall: { bookId: string; file: string } | null = null

/** Opens a section's Recall once the Reader shows it; Recall lives in the sections mode. */
export function requestRecall(bookId: string, file: string): void {
  pendingRecall = { bookId, file }
  if (useReadingStore.getState().mode !== 'sections') useReadingStore.getState().setMode('sections')
}

export function takeRecallRequest(bookId: string, file: string): boolean {
  if (pendingRecall?.bookId !== bookId || pendingRecall.file !== file) return false
  pendingRecall = null
  return true
}
