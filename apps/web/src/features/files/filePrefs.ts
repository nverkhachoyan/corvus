import { readStored, writeStored } from '../../lib/storage.ts'

const WRAP_STORAGE_KEY = 'corvus.fileWrap'
const MARKDOWN_VIEW_STORAGE_KEY = 'corvus.markdownView'

/**
 * Soft-wrap long lines? On until toggled, then remembered: panning sideways loses the line
 * numbers and your place, and the rail's file view is narrow.
 */
export function readWrapPref(): boolean {
  return readStored(WRAP_STORAGE_KEY) !== 'off'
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
