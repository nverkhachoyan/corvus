import { suggestSourceId } from './addSourceForm.logic.ts'

/** What the server accepts as an upload (ADR-0006). */
export const UPLOAD_EXTENSIONS = ['.md', '.markdown', '.mdx'] as const
export const MAX_UPLOAD_BYTES = 512 * 1024
/** For the file picker's `accept`. */
export const UPLOAD_ACCEPT = [...UPLOAD_EXTENSIONS, 'text/markdown'].join(',')

export type PickedFile = {
  key: string
  file: File
  /** The id typed by the learner, or null while it follows the file name. */
  idDraft: string | null
  /** Why it can't be uploaded, decided when it is picked. */
  rejected: string | null
  status: 'ready' | 'uploading' | 'error'
  error: string | null
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot).toLowerCase()
}

/** Why a picked file can't be uploaded, or null when it can. */
export function rejectReason(name: string, bytes: number): string | null {
  if (!(UPLOAD_EXTENSIONS as readonly string[]).includes(extensionOf(name))) {
    return 'Not a Markdown file'
  }
  if (bytes > MAX_UPLOAD_BYTES) return `Larger than ${MAX_UPLOAD_BYTES / 1024} KB`
  return null
}

/** `Ch 6 notes.md` → `ch-6-notes`: the name without its extension, as a source id. */
export function idFromFileName(name: string): string {
  const ext = extensionOf(name)
  return suggestSourceId(ext ? name.slice(0, -ext.length) : name)
}

/**
 * The id each file is added under: its own draft, else one from its name, with `-2`, `-3`…
 * added so it clashes with no existing source and no file above it.
 */
export function resolveIds(
  files: readonly Pick<PickedFile, 'file' | 'idDraft'>[],
  taken: readonly string[],
): string[] {
  const used = new Set(taken)
  return files.map((picked) => {
    if (picked.idDraft !== null) {
      used.add(picked.idDraft)
      return picked.idDraft
    }
    const base = idFromFileName(picked.file.name) || 'upload'
    let id = base
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`
    used.add(id)
    return id
  })
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
}
