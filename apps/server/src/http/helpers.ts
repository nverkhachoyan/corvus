import type { DatabaseSync } from 'node:sqlite'
import type { NotebookDto } from '@corvus/shared/notebooks'
import type { SourceDto } from '@corvus/shared/sources'
import type { Context } from 'hono'
import { readBook } from '../books/meta.ts'
import { coverUrl, getCover } from '../notebooks/cover.ts'
import { getNotebook, type Notebook } from '../notebooks/notebooks.ts'
import { getSource, loadSource, type SourceRecord } from '../registry.ts'
import { getNotebookDefault } from '../settings.ts'
import { BOOK_ROLES } from '../sources/books.ts'
import { readManifest } from '../sources/manifest.ts'
import type { Source } from '../sources/types.ts'
import type { Watcher } from '../watch/watcher.ts'

export const SOURCE_ID_RE = /^[a-z0-9][a-z0-9-]*$/

// Cap uncommitted paths listed in a source DTO; `uncommitted` still holds the full count.
const SOURCE_CHANGES_LIMIT = 500

function readCount(row: unknown): number {
  if (typeof row === 'object' && row !== null && 'count' in row) {
    const val = (row as Record<string, unknown>).count
    if (typeof val === 'number') {
      return val
    }
  }
  return 0
}

export function routeNotebook(db: DatabaseSync, c: Context): Notebook | null {
  return getNotebook(db, c.req.param('notebookId') ?? '')
}

export function unknownNotebook(c: Context) {
  return c.json({ error: `Notebook not found: ${c.req.param('notebookId') ?? ''}` }, 404)
}

export async function readBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    return undefined
  }
}

export function buildNotebookDto(db: DatabaseSync, notebook: Notebook): NotebookDto {
  const count = (sql: string) => readCount(db.prepare(sql).get(notebook.id))
  const latest = db
    .prepare(
      `SELECT MAX(at) AS at FROM (
         SELECT MAX((SELECT MAX(m.created_at) FROM messages m WHERE m.thread_id = t.id)) AS at
           FROM threads t WHERE t.notebook_id = ?1
         UNION ALL SELECT MAX(created_at) FROM threads WHERE notebook_id = ?1
         UNION ALL SELECT MAX(created_at) FROM artifacts WHERE notebook_id = ?1
       )`,
    )
    .get(notebook.id)
  const at = latest && typeof latest.at === 'string' ? latest.at : null
  return {
    id: notebook.id,
    name: notebook.name,
    createdAt: notebook.createdAt,
    sources: count('SELECT COUNT(*) AS count FROM sources WHERE notebook_id = ?'),
    chats: count('SELECT COUNT(*) AS count FROM threads WHERE notebook_id = ?'),
    artifacts: count('SELECT COUNT(*) AS count FROM artifacts WHERE notebook_id = ?'),
    updatedAt: at ?? notebook.createdAt,
    defaultModel: getNotebookDefault(db, notebook.id),
    coverUrl: coverUrl(notebook.id, getCover(db, notebook.id)),
  }
}

export async function buildSourceDto(
  db: DatabaseSync,
  watchers: ReadonlyMap<string, Watcher>,
  record: SourceRecord,
): Promise<SourceDto> {
  const filesRow = db
    .prepare('SELECT COUNT(DISTINCT path) AS count FROM chunks WHERE source_id = ?')
    .get(record.id)
  const chunksRow = db
    .prepare('SELECT COUNT(*) AS count FROM chunks WHERE source_id = ?')
    .get(record.id)

  const files = readCount(filesRow)
  const chunks = readCount(chunksRow)

  let gitInfo: SourceDto['git'] = null
  if (record.kind === 'git') {
    try {
      const source = await loadSource(db, record.id)
      const changes = source.changesSince ? await source.changesSince({ limit: 1 }) : null
      const branch = source.branch ? await source.branch() : null
      gitInfo = {
        branch: branch ?? null,
        head: changes?.head ?? null,
        uncommitted: changes ? changes.uncommitted.length : 0,
        changes: changes ? changes.uncommitted.slice(0, SOURCE_CHANGES_LIMIT) : [],
      }
    } catch {
      gitInfo = {
        branch: null,
        head: null,
        uncommitted: 0,
        changes: [],
      }
    }
  }

  let fileInfo: SourceDto['file'] = null
  if (record.kind === 'file') {
    try {
      const [entry] = await (await loadSource(db, record.id)).list()
      fileInfo = entry ? { path: entry.path, bytes: entry.size } : null
    } catch {
      fileInfo = null
    }
  }

  let bookInfo: SourceDto['book'] = null
  if (record.kind === 'book') {
    try {
      const book = await readBook(await loadSource(db, record.id))
      bookInfo = {
        title: book.title,
        chapters: book.chapters.map((ch) => ({ id: ch.id, title: ch.title })),
      }
    } catch {
      bookInfo = null
    }
  }

  let manifest: SourceDto['manifest'] = null
  if (record.kind === 'git' || record.kind === 'folder') {
    const found = await readManifest(record.rootPath).catch(() => null)
    manifest = found && {
      path: found.path,
      ignore: found.rules?.ignore ?? [],
      roles: found.rules?.roles ?? [],
      error: found.error,
    }
  }

  return {
    id: record.id,
    kind: record.kind,
    rootPath: record.rootPath,
    roles: record.kind === 'book' ? BOOK_ROLES : (record.config.roles ?? []),
    ignore: record.config.ignore ?? [],
    lastIndexedAt: record.lastIndexedAt,
    files,
    chunks,
    git: gitInfo,
    file: fileInfo,
    book: bookInfo,
    manifest,
    watching: watchers.has(record.id),
    editable: (record.kind === 'git' || record.kind === 'folder') && !record.config.readOnly,
    remote: record.config.remote
      ? {
          url: record.config.remote.url,
          pulledAt: record.config.remote.pulledAt ?? null,
          error: record.config.remote.error ?? null,
        }
      : null,
  }
}

export async function resolveLiveVersions(
  db: DatabaseSync,
  entries: readonly { sourceId: string; path: string }[],
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>()
  const sourceCache = new Map<string, Source | null>()

  const getLoadedSource = async (sourceId: string): Promise<Source | null> => {
    if (sourceCache.has(sourceId)) {
      return sourceCache.get(sourceId) ?? null
    }
    let loaded: Source | null = null
    try {
      if (getSource(db, sourceId)) {
        loaded = await loadSource(db, sourceId)
      }
    } catch {
      loaded = null
    }
    sourceCache.set(sourceId, loaded)
    return loaded
  }

  const unique = new Map<string, { sourceId: string; path: string }>()
  for (const entry of entries) {
    unique.set(`${entry.sourceId}:${entry.path}`, entry)
  }

  await Promise.all(
    [...unique.entries()].map(async ([key, { sourceId, path }]) => {
      const source = await getLoadedSource(sourceId)
      if (!source) {
        result.set(key, null)
        return
      }
      try {
        result.set(key, await source.version(path))
      } catch {
        result.set(key, null)
      }
    }),
  )

  return result
}
