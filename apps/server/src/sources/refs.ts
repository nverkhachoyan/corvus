import type { LineRange, Ref, Source } from './types.ts'

const SOURCE_ID_RE = /^[a-z0-9][a-z0-9-]*$/
// Accepts `#L10-20` and the GitHub-style `#L10-L20` that models often write.
const RANGE_FRAGMENT_RE = /^L([1-9]\d*)(?:-L?([1-9]\d*))?$/
// A block of a book (ADR-0013): `#b7f3a2c`.
const BLOCK_FRAGMENT_RE = /^b[0-9a-f]{6,}$/

function validateRange(range: LineRange): void {
  if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)) {
    throw new Error(`Invalid line range: ${range.start}-${range.end}`)
  }
  if (range.start <= 0 || range.end <= 0) {
    throw new Error(`Line numbers must be positive: ${range.start}-${range.end}`)
  }
  if (range.start > range.end) {
    throw new Error(`Line range start (${range.start}) cannot exceed end (${range.end})`)
  }
}

export function parseRef(input: string): Ref {
  const colonIdx = input.indexOf(':')
  if (colonIdx === -1) {
    throw new Error(`Malformed ref (missing ':'): ${input}`)
  }

  const sourceId = input.slice(0, colonIdx)
  if (!SOURCE_ID_RE.test(sourceId)) {
    throw new Error(`Invalid sourceId in ref: ${sourceId}`)
  }

  const rest = input.slice(colonIdx + 1)
  const hashIdx = rest.indexOf('#')
  const path = hashIdx === -1 ? rest : rest.slice(0, hashIdx)

  if (path.length === 0) {
    throw new Error(`Malformed ref (empty path): ${input}`)
  }

  if (hashIdx === -1) {
    return { sourceId, path }
  }

  const fragment = rest.slice(hashIdx + 1)
  if (BLOCK_FRAGMENT_RE.test(fragment)) return { sourceId, path, block: fragment }
  const match = RANGE_FRAGMENT_RE.exec(fragment)
  if (!match) {
    throw new Error(`Malformed line range in ref: ${input}`)
  }

  const startStr = match[1]
  if (startStr === undefined) {
    throw new Error(`Malformed line range in ref: ${input}`)
  }
  const endStr = match[2] ?? startStr

  const start = Number(startStr)
  const end = Number(endStr)
  const range: LineRange = { start, end }
  validateRange(range)

  return { sourceId, path, range }
}

export function formatRef(ref: Ref): string {
  if (!SOURCE_ID_RE.test(ref.sourceId)) {
    throw new Error(`Invalid sourceId in ref: ${ref.sourceId}`)
  }
  if (ref.path.length === 0 || ref.path.includes('#')) {
    throw new Error(`Invalid path in ref: ${ref.path}`)
  }
  if (ref.block) {
    if (!BLOCK_FRAGMENT_RE.test(ref.block)) throw new Error(`Invalid block in ref: ${ref.block}`)
    return `${ref.sourceId}:${ref.path}#${ref.block}`
  }
  if (!ref.range) {
    return `${ref.sourceId}:${ref.path}`
  }

  validateRange(ref.range)
  if (ref.range.start === ref.range.end) {
    return `${ref.sourceId}:${ref.path}#L${ref.range.start}`
  }
  return `${ref.sourceId}:${ref.path}#L${ref.range.start}-${ref.range.end}`
}

const BOUNDARY_RE = /^(<!--.*-->|<a id="[^"]*"><\/a>)\s*$/

/**
 * The lines a block of a book's reading copy holds: from the line after its marker
 * (`<!-- b:7f3a2c -->`) to its last non-blank line before the next marker, anchor or comment.
 */
export function blockRange(text: string, block: string): LineRange | null {
  const lines = text.split('\n')
  const marker = `<!-- b:${block.slice(1)} -->`
  const at = lines.findIndex((line) => line.trimEnd() === marker)
  if (at === -1) return null
  let end = at + 1
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (BOUNDARY_RE.test(line)) break
    if (line.trim() !== '') end = i + 1
  }
  return end > at + 1 || (lines[at + 1] ?? '').trim() !== '' ? { start: at + 2, end } : null
}

/** A block ref as the line range its block holds now; other refs as they are. */
export async function resolveBlock(source: Source, ref: Ref): Promise<Ref> {
  if (!ref.block) return ref
  const range = blockRange(await source.read(ref.path), ref.block)
  if (!range) throw new Error(`${ref.path} has no block ${ref.block}`)
  return { ...ref, range }
}
