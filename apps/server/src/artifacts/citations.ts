import type { ProvenanceDto } from '@corvus/shared/artifacts'
import { formatRef, parseRef, resolveBlock } from '../sources/refs.ts'
import type { Ref, Source } from '../sources/types.ts'

export type CitationCheck = {
  normalized: Map<string, string>
  provenance: ProvenanceDto[]
  errors: string[]
}

function lineCount(text: string): number {
  if (text.length === 0) return 0
  const lines = text.split('\n').length
  return text.endsWith('\n') ? lines - 1 : lines
}

function hasCode(err: unknown): err is { code: unknown } {
  return typeof err === 'object' && err !== null && 'code' in err
}

function message(err: unknown): string {
  if (hasCode(err) && err.code === 'ENOENT') {
    return 'file not found'
  }
  return err instanceof Error ? err.message.replace(/\s+/g, ' ').trim() : String(err)
}

export async function checkCitations(
  refs: readonly string[],
  loadSource: (id: string) => Promise<Source>,
): Promise<CitationCheck> {
  const normalized = new Map<string, string>()
  const errors: string[] = []
  const files = new Map<string, { source: Source; path: string }>()
  const pending: { input: string; key: string; end: number | null; block: string | null }[] = []

  for (const input of new Set(refs)) {
    let ref: ReturnType<typeof parseRef>
    try {
      ref = parseRef(input.trim())
    } catch (err) {
      errors.push(`${input}: ${message(err)}`)
      continue
    }
    let source: Source
    try {
      source = await loadSource(ref.sourceId)
    } catch (err) {
      errors.push(`${input}: ${message(err)}`)
      continue
    }
    const key = `${ref.sourceId}:${ref.path}`
    if (!files.has(key)) {
      files.set(key, { source, path: ref.path })
    }
    normalized.set(input, formatRef(ref))
    pending.push({ input, key, end: ref.range?.end ?? null, block: ref.block ?? null })
  }

  const badFiles = new Set<string>()
  const kept = new Set<string>()
  const unvouched = new Set<string>()
  const lineCounts = new Map<string, number>()
  for (const item of pending) {
    const file = files.get(item.key)
    if (!file || badFiles.has(item.key)) {
      errors.push(`${item.input}: cannot read ${item.key}`)
      normalized.delete(item.input)
      continue
    }
    try {
      if (item.block !== null) {
        const ref = { sourceId: file.source.id, path: file.path, block: item.block }
        let found: Ref
        try {
          found = await resolveBlock(file.source, ref)
        } catch (err) {
          errors.push(`${item.input}: ${message(err)}`)
          normalized.delete(item.input)
          if (hasCode(err)) unvouched.add(item.key)
          else kept.add(item.key)
          continue
        }
        if (found.path !== file.path) {
          const key = `${found.sourceId}:${found.path}`
          if (!files.has(key)) files.set(key, { source: file.source, path: found.path })
          normalized.set(item.input, formatRef({ ...ref, path: found.path }))
          unvouched.add(item.key)
        } else kept.add(item.key)
        continue
      }
      let lines = lineCounts.get(item.key)
      if (lines === undefined) {
        lines = lineCount(await file.source.read(file.path))
        lineCounts.set(item.key, lines)
      }
      if (item.end !== null && item.end > lines) {
        errors.push(`${item.input}: line range ends past the end of the file (${lines} lines)`)
        normalized.delete(item.input)
      }
      kept.add(item.key)
    } catch (err) {
      errors.push(`${item.input}: ${message(err)}`)
      normalized.delete(item.input)
      badFiles.add(item.key)
    }
  }

  const provenance: ProvenanceDto[] = []
  for (const [key, file] of files) {
    if (badFiles.has(key) || (unvouched.has(key) && !kept.has(key))) continue
    try {
      const version = await file.source.version(file.path)
      provenance.push({ sourceId: file.source.id, path: file.path, version })
    } catch (err) {
      errors.push(`${key}: cannot read version: ${message(err)}`)
    }
  }
  provenance.sort((a, b) =>
    a.sourceId === b.sourceId ? a.path.localeCompare(b.path) : a.sourceId.localeCompare(b.sourceId),
  )

  return { normalized, provenance, errors }
}
