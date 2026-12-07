/**
 * The notebook overview (M20): 3–4 sentences on what a notebook's sources cover together, written
 * by a model in one tool-free `complete()` call and cached in `notebook_overviews`.
 *
 * It is written from a small digest built on the server (a book's outline; a repo's README, top
 * level and recent commit subjects; the start of an uploaded file), and its `basis` is the set of
 * source ids plus each book's version. Repo file versions are left out on purpose, so a routine
 * commit never rewrites it.
 */
import type { DatabaseSync } from 'node:sqlite'
import type { ChatProvider } from '@corvus/provider-core/types'
import type { NotebookOverviewDto } from '@corvus/shared/notebooks'
import type { ProviderDto } from '@corvus/shared/providers'
import { BOOK_META_FILE, readBook } from '../books.ts'
import { listSources, loadSource } from '../registry.ts'
import { resolveNotebookDefault } from '../settings.ts'
import type { Source } from '../sources/types.ts'

/** How much of a README or uploaded file goes into the digest. */
const START_CHARS = 1500
/** How much of each source's digest is kept. */
const SOURCE_CHARS = 3000
const TREE_ENTRIES = 40
const COMMIT_SUBJECTS = 8
const MAX_OVERVIEW_CHARS = 1200
const WRITE_TIMEOUT_MS = 120_000
/** After a failed write, wait this long before trying the same basis again on its own. */
const RETRY_AFTER_MS = 5 * 60_000

export const OVERVIEW_SYSTEM = [
  "You write the overview at the top of a learner's study notebook in Corvus.",
  'You are given a digest of each source in the notebook: books (title, author, outline), code',
  'repositories or folders (README start, top-level files, recent commit subjects) and uploaded',
  'documents (their opening).',
  '',
  'Write 3 or 4 plain sentences, under 90 words in all, on what the sources cover together and',
  'how they fit, for the learner who added them. Put 3 to 6 key terms in **bold**; use no other',
  'formatting (no italics, no backticks, no links). Ground every claim strictly in the digest:',
  'never guess at content it does not show. No heading, no list, no preamble, no closing offer;',
  'second person is fine. Reply with the overview text only.',
].join('\n')

export type StoredOverview = {
  text: string
  basis: string
  provider: string | null
  model: string | null
  createdAt: string
}

export function getStoredOverview(db: DatabaseSync, notebookId: string): StoredOverview | null {
  const row = db
    .prepare(
      'SELECT text, basis, provider, model, created_at FROM notebook_overviews WHERE notebook_id = ?',
    )
    .get(notebookId)
  if (!row) return null
  const { text, basis, provider, model, created_at } = row
  if (typeof text !== 'string' || typeof basis !== 'string' || typeof created_at !== 'string') {
    return null
  }
  return {
    text,
    basis,
    provider: typeof provider === 'string' ? provider : null,
    model: typeof model === 'string' ? model : null,
    createdAt: created_at,
  }
}

export function saveOverview(db: DatabaseSync, notebookId: string, overview: StoredOverview): void {
  db.prepare(
    `INSERT INTO notebook_overviews (notebook_id, text, basis, provider, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (notebook_id) DO UPDATE SET text = excluded.text, basis = excluded.basis,
       provider = excluded.provider, model = excluded.model, created_at = excluded.created_at`,
  ).run(
    notebookId,
    overview.text,
    overview.basis,
    overview.provider,
    overview.model,
    overview.createdAt,
  )
}

async function bookVersion(source: Source): Promise<string | null> {
  try {
    return await source.version(BOOK_META_FILE)
  } catch {
    return null
  }
}

/**
 * What an overview is written from: the notebook's source ids, and each book's version (its
 * book.yaml), as a stable string. Null when the notebook has no sources.
 */
export async function overviewBasis(db: DatabaseSync, notebookId: string): Promise<string | null> {
  const records = listSources(db, notebookId)
  if (records.length === 0) return null
  const parts = await Promise.all(
    records.map(async (record) => {
      if (record.kind !== 'book') return record.id
      try {
        const version = await bookVersion(await loadSource(db, record.id))
        return version ? `${record.id}@${version}` : record.id
      } catch {
        return record.id
      }
    }),
  )
  return JSON.stringify(parts.sort())
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`
}

async function bookDigest(source: Source): Promise<string> {
  const book = await readBook(source)
  const lines = [`Book: ${book.title}${book.author ? `, by ${book.author}` : ''}`, 'Chapters:']
  for (const chapter of book.chapters) {
    const sections = chapter.sections.map((s) => s.title).join('; ')
    lines.push(`- ${chapter.title}${sections ? `: ${sections}` : ''}`)
  }
  return lines.join('\n')
}

async function workDigest(source: Source): Promise<string> {
  const entries = await source.list()
  const top = [
    ...new Set(
      entries.map((e) => {
        const slash = e.path.indexOf('/')
        return slash === -1 ? e.path : `${e.path.slice(0, slash)}/`
      }),
    ),
  ].sort()
  const lines = [
    `${source.kind === 'git' ? 'Git repository' : 'Folder'}: ${source.id}`,
    `Top level: ${top.slice(0, TREE_ENTRIES).join(', ')}${top.length > TREE_ENTRIES ? ', …' : ''}`,
  ]
  const readme = entries.find((e) => /^readme(\.(md|markdown|mdx|txt|rst))?$/i.test(e.path))
  if (readme) {
    try {
      const text = await source.read(readme.path)
      lines.push(`${readme.path} (start):`, clip(text.trim(), START_CHARS))
    } catch {
      // An unreadable README just leaves it out.
    }
  }
  if (source.changesSince) {
    try {
      const changes = await source.changesSince({ limit: COMMIT_SUBJECTS })
      if (changes.commits.length > 0) {
        lines.push('Recent commits:', ...changes.commits.map((c) => `- ${c.subject}`))
      }
    } catch {
      // No history is fine.
    }
  }
  return lines.join('\n')
}

async function fileDigest(source: Source): Promise<string> {
  const [entry] = await source.list()
  if (!entry) return `Uploaded file: ${source.id} (empty)`
  const text = await source.read(entry.path)
  return `Uploaded file: ${entry.path} (start):\n${clip(text.trim(), START_CHARS)}`
}

/** The digest an overview is written from: a few KB per source. */
export async function overviewInput(db: DatabaseSync, notebookId: string): Promise<string> {
  const records = listSources(db, notebookId)
  const parts = await Promise.all(
    records.map(async (record) => {
      try {
        const source = await loadSource(db, record.id)
        const digest =
          source.kind === 'book'
            ? await bookDigest(source)
            : source.kind === 'file'
              ? await fileDigest(source)
              : await workDigest(source)
        return clip(digest, SOURCE_CHARS)
      } catch (err) {
        return `${record.kind} source ${record.id}: unreadable (${err instanceof Error ? err.message : String(err)})`
      }
    }),
  )
  return parts.map((p, i) => `<source n="${i + 1}">\n${p}\n</source>`).join('\n\n')
}

/** A model's reply as overview text: no fences, heading or wrapping quotes, and not too long. */
export function cleanOverview(reply: string): string {
  let text = reply.trim()
  text = text.replace(/^```[a-z]*\n?|\n?```$/g, '').trim()
  text = text.replace(/^#+\s.*\n+/, '').trim()
  text = text.replace(/^"([\s\S]*)"$/, '$1').trim()
  text = text.replace(/\s*\n\s*/g, ' ')
  // Only **bold** is shown as such: other emphasis and code marks would show as stray symbols.
  text = text.replace(/`([^`]*)`/g, '$1')
  text = text.replace(/(?<![*\w])[*_]([^*_]+)[*_](?![*\w])/g, '$1')
  if (text.length > MAX_OVERVIEW_CHARS) {
    const cut = text.slice(0, MAX_OVERVIEW_CHARS)
    const end = cut.lastIndexOf('. ')
    text = end > MAX_OVERVIEW_CHARS / 2 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`
  }
  return text
}

export type OverviewWriter = { provider: ChatProvider; model: string | undefined }

/**
 * Who writes the overview: the notebook's resolved default model when its provider has
 * `complete()`, else the first available provider that has it; null when none does.
 */
export function pickOverviewWriter(
  db: DatabaseSync,
  notebookId: string,
  providers: readonly ChatProvider[],
  detected: readonly ProviderDto[],
): OverviewWriter | null {
  const available = (id: string) => detected.some((d) => d.id === id && d.available)
  const capable = providers.filter((p) => p.complete && available(p.id))
  const choice = resolveNotebookDefault(db, notebookId, detected)?.choice
  const preferred = capable.find((p) => p.id === choice?.provider)
  if (preferred) {
    const model = choice?.model && choice.model !== 'default' ? choice.model : undefined
    return { provider: preferred, model }
  }
  const first = capable[0]
  return first ? { provider: first, model: undefined } : null
}

export type OverviewService = {
  /** The cached overview, starting a background write when it is missing or stale. */
  get(notebookId: string): Promise<NotebookOverviewDto>
  /** Rewrites the overview now (unless one is being written) and returns the state. */
  refresh(notebookId: string): Promise<NotebookOverviewDto>
  /** Resolves when the notebook's running write (if any) ends; for tests. */
  settled(notebookId: string): Promise<void>
}

export function createOverviewService(deps: {
  db: DatabaseSync
  providers: readonly ChatProvider[]
  detected: () => Promise<ProviderDto[]>
  log?: (line: string) => void
  now?: () => Date
}): OverviewService {
  const { db } = deps
  const now = deps.now ?? (() => new Date())
  const running = new Map<string, Promise<void>>()
  /** notebook id → the basis whose write failed, and when. */
  const failed = new Map<string, { basis: string; at: number }>()

  function start(notebookId: string, basis: string, writer: OverviewWriter): void {
    const complete = writer.provider.complete
    if (!complete) return
    const write = (async () => {
      try {
        const reply = await complete.call(writer.provider, {
          system: OVERVIEW_SYSTEM,
          text: await overviewInput(db, notebookId),
          model: writer.model,
          timeoutMs: WRITE_TIMEOUT_MS,
        })
        const text = cleanOverview(reply.text)
        if (text === '') throw new Error('The model wrote an empty overview')
        // The notebook may have gone while the model was writing.
        if (!db.prepare('SELECT 1 FROM notebooks WHERE id = ?').get(notebookId)) return
        saveOverview(db, notebookId, {
          text,
          basis,
          provider: writer.provider.id,
          model: reply.model ?? writer.model ?? null,
          createdAt: now().toISOString(),
        })
        failed.delete(notebookId)
      } catch (err) {
        failed.set(notebookId, { basis, at: now().getTime() })
        deps.log?.(`overview: ${notebookId}: ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        running.delete(notebookId)
      }
    })()
    running.set(notebookId, write)
  }

  async function state(notebookId: string, force: boolean): Promise<NotebookOverviewDto> {
    const [basis, detected] = await Promise.all([overviewBasis(db, notebookId), deps.detected()])
    const writer = pickOverviewWriter(db, notebookId, deps.providers, detected)
    const stored = getStoredOverview(db, notebookId)
    if (basis === null) {
      return {
        text: null,
        writing: false,
        stale: false,
        available: writer !== null,
        createdAt: null,
      }
    }
    const stale = stored !== null && stored.basis !== basis
    if (writer && !running.has(notebookId)) {
      const lastFailure = failed.get(notebookId)
      const cooling =
        lastFailure?.basis === basis && now().getTime() - lastFailure.at < RETRY_AFTER_MS
      if (force || ((stored === null || stale) && !cooling)) start(notebookId, basis, writer)
    }
    return {
      text: stored?.text ?? null,
      writing: running.has(notebookId),
      stale,
      available: writer !== null || stored !== null,
      createdAt: stored?.createdAt ?? null,
    }
  }

  return {
    get: (notebookId) => state(notebookId, false),
    refresh: (notebookId) => state(notebookId, true),
    settled: async (notebookId) => {
      await running.get(notebookId)
    },
  }
}
