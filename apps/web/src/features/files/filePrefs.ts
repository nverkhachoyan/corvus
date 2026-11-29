import { isRailDrawerViewport } from '../../app/breakpoints.ts'
import { readStored, writeStored } from '../../lib/storage.ts'

const WRAP_STORAGE_KEY = 'corvus.fileWrap'
const MARKDOWN_VIEW_STORAGE_KEY = 'corvus.markdownView'

/**
 * Soft-wrap long lines? Remembered once toggled; until then on for phones, where panning
 * sideways loses the line numbers and your place, and off on wider screens.
 */
export function readWrapPref(): boolean {
  const stored = readStored(WRAP_STORAGE_KEY)
  if (stored === 'on') return true
  if (stored === 'off') return false
  return isRailDrawerViewport()
}

export function writeWrapPref(wrap: boolean): void {
  writeStored(WRAP_STORAGE_KEY, wrap ? 'on' : 'off')
}

/** Markdown files open rendered unless the source view was chosen last. */
export function readMarkdownPreviewPref(): boolean {
  return readStored(MARKDOWN_VIEW_STORAGE_KEY) !== 'source'
}

export function writeMarkdownPreviewPref(preview: boolean): void {
  writeStored(MARKDOWN_VIEW_STORAGE_KEY, preview ? 'preview' : 'source')
}
