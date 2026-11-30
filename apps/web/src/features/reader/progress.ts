import { readStored, writeStored } from '../../lib/storage.ts'
import { parseProgress, progressKey, type ReadingProgress } from './reader.logic.ts'

/** The reader's place in a chapter (`bookProgressId`), as this browser remembers it. */
export function loadProgress(progressId: string): ReadingProgress {
  return parseProgress(readStored(progressKey(progressId)))
}

export function saveProgress(
  progressId: string,
  update: (progress: ReadingProgress) => ReadingProgress,
): void {
  writeStored(progressKey(progressId), JSON.stringify(update(loadProgress(progressId))))
}
