import { readStored, writeStored } from '../../lib/storage.ts'
import { type GuideProgress, parseProgress, progressKey } from './reader.logic.ts'

/** The reader's place in a guide, as this browser remembers it. */
export function loadProgress(guideId: string): GuideProgress {
  return parseProgress(readStored(progressKey(guideId)))
}

export function saveProgress(
  guideId: string,
  update: (progress: GuideProgress) => GuideProgress,
): void {
  writeStored(progressKey(guideId), JSON.stringify(update(loadProgress(guideId))))
}
