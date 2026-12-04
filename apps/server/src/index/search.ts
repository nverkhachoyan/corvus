import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { Role } from '../sources/index.ts'
import { formatRef, isRefablePath } from '../sources/index.ts'

export type SearchHit = {
  ref: string
  sourceId: string
  path: string
  startLine: number
  endLine: number
  heading: string | null
  role: Role
  snippet: string
  score: number
}

export type SearchOptions = {
  /** Only this notebook's sources. */
  notebookId?: string
  sourceIds?: string[]
  roles?: Role[]
  limit?: number
}

const DEFAULT_LIMIT = 10
const MAX_LIMIT = 50
const MIN_TERM_LENGTH = 3

const TERM_PATTERN = /[\p{L}\p{N}]+(?:[_\-./]+[\p{L}\p{N}]+)*/gu

const STOPWORDS = new Set([
  'the',
  'and',
  'how',
  'what',
  'does',
  'did',
  'my',
  'for',
  'with',
  'from',
  'this',
  'that',
  'where',
  'why',
  'which',
  'about',
  'into',
  'are',
  'was',
  'were',
  'have',
  'has',
  'you',
  'your',
  'can',
  'should',
  'explain',
  'tell',
])

const KNOWN_ROLES: readonly Role[] = ['reference', 'work', 'progress']

function quoteFtsTerm(term: string): string {
  return `"${term.replaceAll('"', '""')}"`
}

/** The query's words too short to search (the trigram index needs 3 characters), deduplicated. */
export function shortTerms(input: string): string[] {
  const short = new Set<string>()
  for (const raw of input.match(TERM_PATTERN) ?? []) {
    if ([...raw].length < MIN_TERM_LENGTH) short.add(raw.toLowerCase())
  }
  return [...short]
}

/** A line telling the user which words were left out of a search, or null when none were. */
export function shortTermsNotice(input: string): string | null {
  const short = shortTerms(input)
  if (short.length === 0) return null
  const list = short.map((term) => `"${term}"`).join(', ')
  return `Search words need at least ${MIN_TERM_LENGTH} characters; ignored ${list}.`
}

// Hidden markup in a book's reading copy: block markers, other comments, and section anchors.
// A snippet can start or end inside a comment, so a cut-off head or tail goes too.
const COMMENT_LINE_RE = /^[ \t]*(?:<!--[\s\S]*?-->|<a id="[^"]*"><\/a>)[ \t]*\n/gm
const COMMENT_RE = /<!--[\s\S]*?(?:-->|$)/g
const COMMENT_TAIL_RE = /^…[^<\n]*?-->/
const ANCHOR_RE = /<a id="[^"]*"><\/a>/g

/** A snippet without hidden markup, with the blank lines it leaves collapsed. */
export function cleanSnippet(snippet: string): string {
  return snippet
    .replace(COMMENT_TAIL_RE, '…')
    .replace(COMMENT_LINE_RE, '')
    .replace(COMMENT_RE, '')
    .replace(ANCHOR_RE, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function buildFtsQuery(input: string, mode: 'all' | 'any'): string | null {
  const matches = input.match(TERM_PATTERN)
  if (!matches) {
    return null
  }

  const seen = new Set<string>()
  const terms: string[] = []

  for (const raw of matches) {
    const term = raw.toLowerCase()
    if ([...term].length < MIN_TERM_LENGTH) {
      continue
    }
    if (STOPWORDS.has(term)) {
      continue
    }
    if (seen.has(term)) {
      continue
    }
    seen.add(term)
    terms.push(quoteFtsTerm(term))
  }

  if (terms.length === 0) {
    return null
  }

  const joiner = mode === 'all' ? ' AND ' : ' OR '
  return terms.join(joiner)
}

function parseRole(value: unknown): Role {
  const role = KNOWN_ROLES.find((r) => r === value)
  if (!role) {
    throw new Error(`Unexpected chunk role: ${String(value)}`)
  }
  return role
}

function toHitRow(row: Record<string, unknown>): { id: number; hit: SearchHit } | null {
  const { id, source_id, path, start_line, end_line, heading, role, snippet } = row
  // Not named `rank`: that is FTS5's built-in hidden column, which ignores our column weights.
  const rank = row.weighted_rank
  if (
    typeof id !== 'number' ||
    typeof source_id !== 'string' ||
    typeof path !== 'string' ||
    typeof start_line !== 'number' ||
    typeof end_line !== 'number' ||
    (heading !== null && typeof heading !== 'string') ||
    typeof snippet !== 'string' ||
    typeof rank !== 'number'
  ) {
    throw new Error('Malformed search result row')
  }

  // A path indexed before refs could name it; skip it rather than fail the whole search.
  if (!isRefablePath(path)) return null

  const parsedRole = parseRole(role)
  const score = rank === 0 ? 0 : -rank

  return {
    id,
    hit: {
      ref: formatRef({
        sourceId: source_id,
        path,
        range: { start: start_line, end: end_line },
      }),
      sourceId: source_id,
      path,
      startLine: start_line,
      endLine: end_line,
      heading,
      role: parsedRole,
      snippet: cleanSnippet(snippet),
      score,
    },
  }
}

export function search(db: DatabaseSync, query: string, opts?: SearchOptions): SearchHit[] {
  const rawLimit = opts?.limit ?? DEFAULT_LIMIT
  if (!Number.isFinite(rawLimit) || rawLimit <= 0) {
    return []
  }
  const limit = Math.min(Math.floor(rawLimit), MAX_LIMIT)

  const sourceIds = opts?.sourceIds
  if (sourceIds !== undefined && sourceIds.length === 0) {
    return []
  }

  const roles = opts?.roles
  if (roles !== undefined && roles.length === 0) {
    return []
  }

  const allQuery = buildFtsQuery(query, 'all')
  if (allQuery === null) {
    return []
  }

  const conditions: string[] = ['chunks_fts MATCH ?']
  const filterParams: SQLInputValue[] = []

  if (opts?.notebookId !== undefined) {
    conditions.push('c.source_id IN (SELECT id FROM sources WHERE notebook_id = ?)')
    filterParams.push(opts.notebookId)
  }
  if (sourceIds !== undefined) {
    conditions.push(`c.source_id IN (${sourceIds.map(() => '?').join(', ')})`)
    filterParams.push(...sourceIds)
  }

  if (roles !== undefined) {
    conditions.push(`c.role IN (${roles.map(() => '?').join(', ')})`)
    filterParams.push(...roles)
  }

  const sql = `
    SELECT
      c.id,
      c.source_id,
      c.path,
      c.start_line,
      c.end_line,
      c.heading,
      c.role,
      snippet(chunks_fts, 0, '«', '»', '…', 64) AS snippet,
      bm25(chunks_fts, 1.0, 4.0, 5.0) AS weighted_rank
    FROM chunks_fts
    JOIN chunks AS c ON c.id = chunks_fts.rowid
    WHERE ${conditions.join(' AND ')}
    ORDER BY weighted_rank ASC, c.id ASC
    LIMIT ?
  `

  const stmt = db.prepare(sql)

  const hits: SearchHit[] = []
  const seenIds = new Set<number>()

  const runPass = (ftsQuery: string): void => {
    // Fetch extra rows so hits already taken by an earlier pass don't eat the limit.
    const rows = stmt.all(ftsQuery, ...filterParams, limit + hits.length)
    for (const row of rows) {
      const parsed = toHitRow(row)
      if (parsed === null || seenIds.has(parsed.id)) {
        continue
      }
      seenIds.add(parsed.id)
      hits.push(parsed.hit)
      if (hits.length >= limit) {
        break
      }
    }
  }

  runPass(allQuery)

  if (hits.length < limit) {
    const anyQuery = buildFtsQuery(query, 'any')
    if (anyQuery !== null && anyQuery !== allQuery) {
      runPass(anyQuery)
    }
  }

  return hits
}
