import type { LineRange, Ref, Source } from './types.ts'

const SOURCE_ID_RE = /^[a-z0-9][a-z0-9-]*$/
// Accepts `#L10-20` and GitHub-style `#L10-L20`.
const RANGE_FRAGMENT_RE = /^L([1-9]\d*)(?:-L?([1-9]\d*))?$/
const BLOCK_FRAGMENT_RE = /^b[0-9a-f]{6,}$/
// Matches `#` tails that look like fragments so paths containing `#` (e.g. `notes #1.md`) parse unambiguously.
const FRAGMENT_LIKE_RE = /^(?:$|L[\d-]|b[0-9a-f]*$)/

export function isRefablePath(path: string): boolean {
  if (path.length === 0) return false
  const hashIdx = path.lastIndexOf('#')
  return hashIdx === -1 || !FRAGMENT_LIKE_RE.test(path.slice(hashIdx + 1))
}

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
  const lastHash = rest.lastIndexOf('#')
  const hashIdx = lastHash !== -1 && FRAGMENT_LIKE_RE.test(rest.slice(lastHash + 1)) ? lastHash : -1
  const path = hashIdx === -1 ? rest : rest.slice(0, hashIdx)

  if (!isRefablePath(path)) {
    throw new Error(
      path.length === 0 ? `Malformed ref (empty path): ${input}` : `Malformed ref: ${input}`,
    )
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
  if (!isRefablePath(ref.path)) {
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

const BOOK_READING_COPY = /^(ch\d+)\/[^/]+\.md$/

function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT'
}

// A book's block ids outlive its section files: re-adding or re-splitting a chapter renames and
// regroups sections, so a block ref is followed to the reading copy that holds the block now.
async function movedBlock(source: Source, ref: Ref & { block: string }): Promise<Ref | null> {
  if (source.kind !== 'book') return null
  const chapter = BOOK_READING_COPY.exec(ref.path)?.[1]
  const files = (await source.list())
    .map((entry) => entry.path)
    .filter((path) => path !== ref.path && BOOK_READING_COPY.test(path))
  const near = (path: string) => (chapter && path.startsWith(`${chapter}/`) ? 0 : 1)
  files.sort((a, b) => near(a) - near(b) || a.localeCompare(b))
  for (const path of files) {
    const range = blockRange(await source.read(path), ref.block)
    if (range) return { ...ref, path, range }
  }
  return null
}

export async function resolveBlock(source: Source, ref: Ref): Promise<Ref> {
  const { block } = ref
  if (!block) return ref
  let text: string
  try {
    text = await source.read(ref.path)
  } catch (err) {
    if (!isMissing(err)) throw err
    const moved = await movedBlock(source, { ...ref, block })
    if (moved) return moved
    throw err
  }
  const range = blockRange(text, block)
  if (range) return { ...ref, range }
  const moved = await movedBlock(source, { ...ref, block })
  if (moved) return moved
  throw new Error(`${ref.path} has no block ${block}`)
}
