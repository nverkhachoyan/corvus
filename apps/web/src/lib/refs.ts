export type LineRange = {
  start: number
  end: number
}

export type ParsedRef = {
  ref: string
  sourceId: string
  path: string
  range: LineRange | null
  /** A block of a book, e.g. `b5d20aa`. */
  block?: string
}

export type TextSegment = string | ParsedRef

const BEFORE_ID_DISALLOWED_RE = /[A-Za-z0-9_:/-]/
const TRAILING_PUNCT_RE = /[.,;:!?]+$/
const RANGE_SUFFIX_RE = /#L([1-9]\d*)(?:-L?([1-9]\d*))?$/
const BLOCK_SUFFIX_RE = /^#(b[0-9a-f]{6,})$/
const CANDIDATE_PATH_RE = /[^\s`"'<>()[\]{}]+/

// What follows a ref's last `#` when it is (an attempt at) a fragment; mirrors the server's rule.
const FRAGMENT_LIKE_RE = /^(?:$|L[\d-]|b[0-9a-f]*$)/

/**
 * A ref without its `#L…` or `#b…` fragment. A path may itself hold `#` (`notes #1.md`), so only
 * a fragment after the last `#` is removed.
 */
export function refBase(ref: string): string {
  const hashIdx = ref.lastIndexOf('#')
  if (hashIdx === -1 || hashIdx < ref.indexOf(':')) return ref
  return FRAGMENT_LIKE_RE.test(ref.slice(hashIdx + 1)) ? ref.slice(0, hashIdx) : ref
}

/** The path part of a ref, without its source id or fragment. */
export function refPath(ref: string): string {
  const colonIdx = ref.indexOf(':')
  return colonIdx === -1 ? '' : refBase(ref).slice(colonIdx + 1)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function formatCanonicalRef(
  sourceId: string,
  path: string,
  range: LineRange | null,
): string {
  if (!range) {
    return `${sourceId}:${path}`
  }
  if (range.start === range.end) {
    return `${sourceId}:${path}#L${range.start}`
  }
  return `${sourceId}:${path}#L${range.start}-${range.end}`
}

/**
 * Splits `text` into plain string segments and parsed Corvus refs matching
 * `<sourceId>:<path>[#Lx[-[L]y]]` only for known source ids.
 */
export function splitRefs(text: string, sourceIds: Iterable<string>): TextSegment[] {
  if (text.length === 0) return []

  const uniqueIds = Array.from(new Set(sourceIds))
    .filter((id) => id.length > 0)
    .sort((a, b) => b.length - a.length)

  if (uniqueIds.length === 0) {
    return [text]
  }

  const idsPattern = uniqueIds.map(escapeRegExp).join('|')
  const candidateRe = new RegExp(`(${idsPattern}):(${CANDIDATE_PATH_RE.source})`, 'g')

  const segments: TextSegment[] = []
  let lastIndex = 0

  for (const match of text.matchAll(candidateRe)) {
    const matchIndex = match.index
    const sourceId = match[1]
    const rawBody = match[2]
    if (matchIndex === undefined || sourceId === undefined || rawBody === undefined) {
      continue
    }

    // Ensure `<sourceId>:` isn't embedded in a longer identifier, path, or URL.
    if (matchIndex > 0) {
      const prevChar = text[matchIndex - 1]
      if (prevChar !== undefined && BEFORE_ID_DISALLOWED_RE.test(prevChar)) {
        continue
      }
    }

    // Trim trailing sentence punctuation (e.g. `sysprog:main.c.` or `sysprog:main.c#L1-5,`).
    const trimmedBody = rawBody.replace(TRAILING_PUNCT_RE, '')
    if (trimmedBody.length === 0) {
      continue
    }

    // Disallow absolute paths or URL schemes like `sysprog://...`.
    if (trimmedBody.startsWith('/')) {
      continue
    }

    let path = trimmedBody
    let range: LineRange | null = null
    let block: string | null = null
    let consumedBodyLen = trimmedBody.length

    const hashIdx = trimmedBody.indexOf('#')
    if (hashIdx !== -1) {
      const beforeHash = trimmedBody.slice(0, hashIdx)
      const fragmentPart = trimmedBody.slice(hashIdx)
      const rangeMatch = RANGE_SUFFIX_RE.exec(fragmentPart)
      const blockMatch = BLOCK_SUFFIX_RE.exec(fragmentPart)
      if (blockMatch?.[1]) {
        path = beforeHash
        block = blockMatch[1]
      } else if (rangeMatch) {
        const start = Number(rangeMatch[1])
        const end = rangeMatch[2] !== undefined ? Number(rangeMatch[2]) : start
        if (
          Number.isSafeInteger(start) &&
          Number.isSafeInteger(end) &&
          start >= 1 &&
          end >= start
        ) {
          path = beforeHash
          range = { start, end }
        } else {
          continue
        }
      } else {
        // Malformed fragment (e.g., `#L0` or `#other`): do not treat as a valid ref.
        continue
      }
    }

    // Also trim trailing punctuation on the path itself when no range was present
    // or if somehow left before `#`.
    if (range === null && block === null) {
      const cleanPath = path.replace(TRAILING_PUNCT_RE, '')
      consumedBodyLen = cleanPath.length
      path = cleanPath
    }

    if (path.length === 0 || path.includes('..')) {
      continue
    }

    if (matchIndex > lastIndex) {
      segments.push(text.slice(lastIndex, matchIndex))
    }

    segments.push(
      block
        ? { ref: `${sourceId}:${path}#${block}`, sourceId, path, range: null, block }
        : { ref: formatCanonicalRef(sourceId, path, range), sourceId, path, range },
    )

    lastIndex = matchIndex + sourceId.length + 1 + consumedBodyLen
  }

  if (lastIndex < text.length) {
    segments.push(text.slice(lastIndex))
  }

  return segments
}

export function isParsedRef(segment: TextSegment): segment is ParsedRef {
  return typeof segment !== 'string'
}

/** A short chip label: the file name and line range, e.g. `main.c:253-268`. */
export function shortRefLabel(ref: string): string {
  const hashAt = ref.lastIndexOf('#L')
  const location = hashAt >= 0 ? ref.slice(0, hashAt) : ref
  const path = location.slice(location.indexOf(':') + 1)
  const name = path.split('/').filter(Boolean).at(-1) ?? path
  if (hashAt < 0) return name
  const [start, end] = ref
    .slice(hashAt + 2)
    .replace(/L/g, '')
    .split('-')
  return end && end !== start ? `${name}:${start}-${end}` : `${name}:${start}`
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const BARE_RANGE_RE = /(?<![\w/.:#-])#L([1-9]\d*)(?:-L?([1-9]\d*))?(?![\w-])/g
const BARE_BLOCK_RE = /(?<![\w/.:#-])#(b[0-9a-f]{6,})(?![\w-])/g
/** A book section's file (`ch06/09-the-statx-system-call.md`), whose blocks a bare `#b…` names. */
const BOOK_FILE_RE = /^ch\d+\/.+\.md$/

/**
 * Agents often cite a file once in full and then write only `#L43` or `#L27-47` for later lines,
 * or `#b7f3a2c` for later paragraphs of a book. Expands each bare range to the most recent full
 * ref before it, and each bare block to the most recent book ref, so it becomes a chip too.
 * Text inside fenced code blocks is left alone, and a bare fragment with no ref before it stays.
 */
export function expandBareRanges(text: string, sourceIds: Iterable<string>): string {
  if (!text.includes('#L') && !text.includes('#b')) return text
  const ids = Array.from(sourceIds)
  let base: string | null = null
  let blockBase: string | null = null
  let fence: string | null = null
  const out: string[] = []

  for (const line of text.split('\n')) {
    const fenceMatch = FENCE_RE.exec(line)
    if (fence !== null) {
      if (fenceMatch?.[1]?.startsWith(fence)) fence = null
      out.push(line)
      continue
    }
    if (fenceMatch?.[1]) {
      fence = fenceMatch[1]
      out.push(line)
      continue
    }

    let expanded = ''
    for (const segment of splitRefs(line, ids)) {
      if (isParsedRef(segment)) {
        base = formatCanonicalRef(segment.sourceId, segment.path, null)
        if (segment.block || BOOK_FILE_RE.test(segment.path)) blockBase = base
        expanded += segment.ref
        continue
      }
      const current: string | null = base
      const currentBook: string | null = blockBase
      let piece = current
        ? segment.replace(BARE_RANGE_RE, (match, start: string, end: string | undefined) =>
            end !== undefined && Number(end) < Number(start) ? match : `${current}${match}`,
          )
        : segment
      if (currentBook) piece = piece.replace(BARE_BLOCK_RE, (match) => `${currentBook}${match}`)
      expanded += piece
    }
    out.push(expanded)
  }
  return out.join('\n')
}

/** A file's name with its folder, e.g. `chapter06/README.md`, for lists of cited files. */
export function pathWithFolder(path: string): string {
  return path.split('/').filter(Boolean).slice(-2).join('/')
}
