import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Role } from '@corvus/shared/common'
import type { NotebookFileDto } from '@corvus/shared/notebooks'
import type {
  AddSourceRequest,
  CloneSourceRequest,
  FileDto,
  IndexResultDto,
  ListDto,
  ListEntryDto,
  PullResultDto,
  SearchHitDto,
  UploadSourceRequest,
  WebsiteSourceRequest,
  WebsiteSourceResult,
} from '@corvus/shared/sources'
import { Hono } from 'hono'
import { z } from 'zod'
import { readBook } from '../books/meta.ts'
import { indexSource, SourceRemovedError } from '../index/indexer.ts'
import { search } from '../index/search.ts'
import { addWebsiteBook, checkSiteUrl } from '../ingest/website.ts'
import type { SourceKind } from '../registry.ts'
import {
  addSource,
  assertNewSourceId,
  deleteSource,
  getSource,
  listSources,
  loadSource,
  removeSource,
} from '../registry.ts'
import { addRemoteSource, pullRemoteSource } from '../remotes.ts'
import { withSourceLock } from '../source-lock.ts'
import { isEnoent } from '../sources/files.ts'
import { isRefablePath, parseRef, resolveBlock } from '../sources/refs.ts'
import type { Ref, Source, SourceConfig } from '../sources/types.ts'
import { checkUpload, removeUpload, writeUpload } from '../sources/uploads.ts'
import type { Watcher } from '../watch/watcher.ts'
import { buildSourceDto, routeNotebook, SOURCE_ID_RE, unknownNotebook } from './helpers.ts'

function parseListRef(input: string): { sourceId: string; dirPath: string } {
  const colonIdx = input.indexOf(':')
  if (colonIdx === -1) {
    throw new Error(`Malformed ref (missing ':'): ${input}. Use "source:" or "source:dir/path".`)
  }
  const sourceId = input.slice(0, colonIdx)
  if (!SOURCE_ID_RE.test(sourceId)) {
    throw new Error(`Invalid sourceId in ref: ${sourceId}`)
  }
  const rest = input.slice(colonIdx + 1)
  if (rest.includes('#')) {
    throw new Error(`Directory ref must not include a line range: ${input}`)
  }
  if (rest.includes('\0')) {
    throw new Error(`Invalid path in ref: ${input}`)
  }
  if (rest.startsWith('/')) {
    throw new Error(`Path must be relative to source root: ${input}`)
  }
  const dirPath = rest.replace(/\/+$/, '')
  if (dirPath.split('/').includes('..')) {
    throw new Error(`Path must not contain ".." segments: ${input}`)
  }
  return { sourceId, dirPath }
}

const AddSourceSchema = z.object({
  id: z.string().regex(SOURCE_ID_RE, 'Invalid source id'),
  path: z.string().min(1, 'Path is required'),
  kind: z.enum(['git', 'folder']).optional(),
  ignore: z.array(z.string()).optional(),
  roles: z
    .array(
      z.object({
        glob: z.string().min(1),
        role: z.enum(['reference', 'work', 'progress']),
      }),
    )
    .optional(),
})

const CloneSourceSchema = z.object({
  id: z.string().regex(SOURCE_ID_RE, 'Invalid source id'),
  url: z.string().min(1, 'A repository address is required').max(2000),
  ignore: z.array(z.string()).optional(),
  roles: z
    .array(
      z.object({
        glob: z.string().min(1),
        role: z.enum(['reference', 'work', 'progress']),
      }),
    )
    .optional(),
})

const UploadSourceSchema = z.object({
  id: z.string().regex(SOURCE_ID_RE, 'Invalid source id'),
  name: z.string().min(1, 'File name is required'),
  text: z.string(),
})

const WebsiteSourceSchema = z.object({
  id: z.string().regex(SOURCE_ID_RE, 'Invalid source id'),
  url: z.string().min(1, 'A URL is required').max(2000),
  title: z.string().max(300).optional(),
})

export function sourceRoutes(deps: {
  db: DatabaseSync
  watchers: Map<string, Watcher>
  startWatcher: (id: string) => Promise<void>
  uploadsDir?: string
  booksDir?: string
  reposDir?: string
  ingestDataDir?: string
}): Hono {
  const app = new Hono()

  app.get('/api/notebooks/:notebookId/sources', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const sources = listSources(deps.db, notebook.id)
    const sourceDtos = await Promise.all(
      sources.map((s) => buildSourceDto(deps.db, deps.watchers, s)),
    )
    return c.json(sourceDtos)
  })

  app.post('/api/notebooks/:notebookId/sources', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }

    const parseResult = AddSourceSchema.safeParse(body)
    if (!parseResult.success) {
      return c.json({ error: parseResult.error.issues[0]?.message ?? 'Invalid request body' }, 400)
    }

    const reqData: AddSourceRequest = parseResult.data
    // Reject relative paths so remote clients never silently resolve against the server's cwd.
    const rawPath = reqData.path.trim()
    const expanded =
      rawPath === '~' || rawPath.startsWith('~/') ? join(homedir(), rawPath.slice(1)) : rawPath
    if (!isAbsolute(expanded)) {
      return c.json({ error: `Use an absolute path (or ~/...): ${rawPath}` }, 400)
    }
    const rootPath = resolve(expanded)
    if (!existsSync(rootPath)) {
      return c.json({ error: `Path does not exist: ${rootPath}` }, 400)
    }

    const kind: SourceKind = reqData.kind ?? (existsSync(join(rootPath, '.git')) ? 'git' : 'folder')
    const config: SourceConfig = {}
    if (reqData.ignore && reqData.ignore.length > 0) {
      config.ignore = reqData.ignore
    }
    if (reqData.roles && reqData.roles.length > 0) {
      config.roles = reqData.roles
    }

    let source: Source
    try {
      source = await addSource(deps.db, {
        id: reqData.id,
        notebookId: notebook.id,
        kind,
        rootPath,
        config,
      })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }

    try {
      await indexSource(deps.db, source)
    } catch (err) {
      removeSource(deps.db, reqData.id)
      return c.json(
        { error: `Indexing failed: ${err instanceof Error ? err.message : String(err)}` },
        500,
      )
    }

    try {
      await deps.startWatcher(reqData.id)
    } catch {
      // Watcher failure is non-fatal; the source is already registered and indexed.
    }

    const record = getSource(deps.db, reqData.id)
    if (!record) {
      return c.json({ error: 'Source registered but not found' }, 500)
    }

    const sourceDto = await buildSourceDto(deps.db, deps.watchers, record)
    return c.json(sourceDto, 201)
  })

  app.post('/api/notebooks/:notebookId/sources/clone', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    if (!deps.reposDir) {
      return c.json({ error: 'Cloning repositories is not set up on this server' }, 503)
    }
    const parsed = CloneSourceSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' }, 400)
    }
    const reqData: CloneSourceRequest = parsed.data
    const config: SourceConfig = {}
    if (reqData.ignore && reqData.ignore.length > 0) config.ignore = reqData.ignore
    if (reqData.roles && reqData.roles.length > 0) config.roles = reqData.roles
    let source: Source
    try {
      source = await addRemoteSource(deps.db, {
        id: reqData.id,
        notebookId: notebook.id,
        url: reqData.url,
        reposDir: deps.reposDir,
        config,
      })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
    try {
      await indexSource(deps.db, source)
    } catch (err) {
      await deleteSource(deps.db, source.id, {
        uploadsDir: deps.uploadsDir ?? '',
        booksDir: deps.booksDir ?? '',
      }).catch(() => false)
      return c.json(
        { error: `Indexing failed: ${err instanceof Error ? err.message : String(err)}` },
        500,
      )
    }
    try {
      await deps.startWatcher(source.id)
    } catch {
      // Watcher failure is non-fatal; the source is already registered and indexed.
    }
    const record = getSource(deps.db, source.id)
    if (!record) return c.json({ error: 'Source registered but not found' }, 500)
    return c.json(await buildSourceDto(deps.db, deps.watchers, record), 201)
  })

  app.post('/api/sources/:id/pull', async (c) => {
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (!record) return c.json({ error: `Unknown source: ${id}` }, 404)
    if (!record.config.remote) {
      return c.json(
        { error: `${id} is not a repository Corvus cloned, so there is nothing to pull` },
        400,
      )
    }
    try {
      const result = await pullRemoteSource(deps.db, id)
      const body: PullResultDto = result
      return c.json(body)
    } catch (err) {
      if (err instanceof SourceRemovedError || !getSource(deps.db, id)) {
        return c.json({ error: `Source ${id} was removed` }, 409)
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 502)
    }
  })

  app.post('/api/notebooks/:notebookId/sources/upload', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const uploadsDir = deps.uploadsDir
    if (!uploadsDir) {
      return c.json({ error: 'Uploads are not available on this server' }, 503)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parseResult = UploadSourceSchema.safeParse(body)
    if (!parseResult.success) {
      return c.json({ error: parseResult.error.issues[0]?.message ?? 'Invalid request body' }, 400)
    }
    const reqData: UploadSourceRequest = parseResult.data
    const check = checkUpload(reqData.name, reqData.text)
    if (!check.ok) {
      return c.json({ error: check.error }, 400)
    }
    const failure = await withSourceLock(deps.db, reqData.id, () =>
      addUpload(deps.db, uploadsDir, notebook.id, reqData.id, check.name, reqData.text),
    )
    if (failure) return c.json({ error: failure.error }, failure.status)

    const record = getSource(deps.db, reqData.id)
    if (!record) {
      return c.json({ error: 'Source registered but not found' }, 500)
    }
    return c.json(await buildSourceDto(deps.db, deps.watchers, record), 201)
  })

  app.post('/api/notebooks/:notebookId/sources/website', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const dataDir = deps.ingestDataDir
    if (!dataDir || !deps.booksDir) {
      return c.json({ error: 'Books are not set up on this server' }, 503)
    }
    const parsed = WebsiteSourceSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' }, 400)
    }
    const reqData: WebsiteSourceRequest = parsed.data
    const checked = checkSiteUrl(reqData.url)
    if (!checked.ok) return c.json({ error: checked.error }, 400)
    let result: Awaited<ReturnType<typeof addWebsiteBook>>
    try {
      result = await addWebsiteBook(deps.db, {
        id: reqData.id,
        notebookId: notebook.id,
        url: checked.url,
        title: reqData.title,
        dataDir,
        dirs: { uploadsDir: deps.uploadsDir ?? '', booksDir: deps.booksDir },
      })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
    const record = getSource(deps.db, result.id)
    if (!record) return c.json({ error: 'Source registered but not found' }, 500)
    const body: WebsiteSourceResult = {
      source: await buildSourceDto(deps.db, deps.watchers, record),
      chapters: result.chapters.length,
      warnings: result.warnings,
    }
    return c.json(body, 201)
  })

  app.delete('/api/sources/:id', async (c) => {
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (!record) {
      return c.json({ error: `Unknown source: ${id}` }, 404)
    }
    if (record.kind === 'file' && !deps.uploadsDir) {
      return c.json({ error: 'Uploads are not available on this server' }, 503)
    }
    if (record.kind === 'book' && !deps.booksDir) {
      return c.json({ error: 'Books are not available on this server' }, 503)
    }
    const watcher = deps.watchers.get(id)
    if (watcher) {
      await watcher.close()
      deps.watchers.delete(id)
    }
    try {
      await deleteSource(deps.db, id, {
        uploadsDir: deps.uploadsDir ?? '',
        booksDir: deps.booksDir ?? '',
      })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
    return c.json({ ok: true })
  })

  app.post('/api/sources/:id/index', async (c) => {
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (!record) {
      return c.json({ error: `Unknown source: ${id}` }, 404)
    }
    try {
      const source = await loadSource(deps.db, id)
      const start = performance.now()
      const stats = await indexSource(deps.db, source)
      const durationMs = Math.round(performance.now() - start)
      const result: IndexResultDto = {
        added: stats.added,
        updated: stats.updated,
        removed: stats.removed,
        unchanged: stats.unchanged,
        chunks: stats.chunks,
        durationMs,
      }
      return c.json(result)
    } catch (err) {
      if (err instanceof SourceRemovedError || !getSource(deps.db, id)) {
        return c.json({ error: `Source ${id} was removed` }, 409)
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.get('/api/files', async (c) => {
    const refQuery = c.req.query('ref')
    if (!refQuery) {
      return c.json({ error: 'Missing ref parameter' }, 400)
    }

    let parsed: Ref
    try {
      parsed = parseRef(refQuery)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }

    const record = getSource(deps.db, parsed.sourceId)
    if (!record) {
      return c.json({ error: `Unknown source: ${parsed.sourceId}` }, 404)
    }

    let source: Source
    try {
      source = await loadSource(deps.db, parsed.sourceId)
    } catch (_err) {
      return c.json({ error: `Cannot load source: ${parsed.sourceId}` }, 500)
    }

    try {
      parsed = await resolveBlock(source, parsed)
      const text = await source.read(parsed.path)
      const totalLines =
        text.length === 0 ? 0 : (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n').length
      const fileDto: FileDto = {
        ref: refQuery,
        sourceId: parsed.sourceId,
        path: parsed.path,
        text,
        totalLines,
        range: parsed.range ? { start: parsed.range.start, end: parsed.range.end } : null,
      }
      return c.json(fileDto)
    } catch (err) {
      if (isEnoent(err)) {
        return c.json({ error: `File not found: ${parsed.path}` }, 404)
      }
      const msg = err instanceof Error ? err.message : String(err)
      if (
        msg.includes('..') ||
        msg.includes('traverses outside') ||
        msg.includes('resolves outside')
      ) {
        return c.json(
          { error: 'Invalid path: path cannot contain ".." or escape source root' },
          400,
        )
      }
      if (
        msg.includes('is not a regular file') ||
        (typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { code?: string }).code === 'EISDIR')
      ) {
        return c.json({ error: `Path is not a regular file: ${parsed.path}` }, 400)
      }
      if (msg.includes('exceeds maxFileBytes')) {
        return c.json({ error: 'File exceeds maximum allowed size' }, 400)
      }
      if (msg.includes('binary file')) {
        return c.json({ error: `Refusing to read binary file: ${parsed.path}` }, 400)
      }
      return c.json({ error: `Cannot read file: ${parsed.path}` }, 400)
    }
  })

  app.get('/api/list', async (c) => {
    const refQuery = c.req.query('ref')
    if (!refQuery) {
      return c.json({ error: 'Missing ref parameter' }, 400)
    }

    let parsed: { sourceId: string; dirPath: string }
    try {
      parsed = parseListRef(refQuery)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }

    const record = getSource(deps.db, parsed.sourceId)
    if (!record) {
      return c.json({ error: `Unknown source: ${parsed.sourceId}` }, 404)
    }

    let source: Source
    try {
      source = await loadSource(deps.db, parsed.sourceId)
    } catch (_err) {
      return c.json({ error: `Cannot load source: ${parsed.sourceId}` }, 500)
    }

    const entries = await source.list()
    const prefix = parsed.dirPath === '' ? '' : `${parsed.dirPath}/`
    const dirMap = new Map<string, ListEntryDto>()
    const fileList: ListEntryDto[] = []

    for (const entry of entries) {
      if (prefix !== '' && !entry.path.startsWith(prefix)) {
        continue
      }
      const rest = entry.path.slice(prefix.length)
      const slashIdx = rest.indexOf('/')
      if (slashIdx === -1) {
        fileList.push({
          name: rest,
          path: entry.path,
          kind: 'file',
          size: entry.size,
        })
      } else {
        const dirName = rest.slice(0, slashIdx)
        const dirRelPath = prefix === '' ? dirName : `${parsed.dirPath}/${dirName}`
        if (!dirMap.has(dirName)) {
          dirMap.set(dirName, {
            name: dirName,
            path: dirRelPath,
            kind: 'dir',
          })
        }
      }
    }

    const sortedDirs = [...dirMap.values()].sort((a, b) => a.name.localeCompare(b.name))
    fileList.sort((a, b) => a.name.localeCompare(b.name))

    const listDto: ListDto = {
      ref: refQuery,
      entries: [...sortedDirs, ...fileList],
    }
    return c.json(listDto)
  })

  app.get('/api/notebooks/:notebookId/files', async (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)

    const q = (c.req.query('q') ?? '').trim().toLowerCase()
    const limitParam = c.req.query('limit')
    let limit = 1000
    if (limitParam !== undefined) {
      const parsed = Number(limitParam)
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return c.json({ error: 'Limit must be a positive integer' }, 400)
      }
      limit = Math.min(parsed, 2000)
    }

    const records = listSources(deps.db, notebook.id)
    const perSource = await Promise.all(
      records.map(async (record): Promise<NotebookFileDto[]> => {
        let source: Source
        try {
          source = await loadSource(deps.db, record.id)
        } catch {
          return []
        }

        if (record.kind === 'book') {
          try {
            const book = await readBook(source)
            const items: NotebookFileDto[] = []
            for (const ch of book.chapters) {
              const chNum = /^ch0*(\d+)$/.exec(ch.id)?.[1]
              const chLabel = chNum ? `Ch. ${chNum}` : ch.title
              for (const sec of ch.sections) {
                if (!isRefablePath(sec.file)) continue
                const detail = sec.pages ? `${chLabel} · p. ${sec.pages}` : chLabel
                items.push({
                  ref: `${record.id}:${sec.file}`,
                  sourceId: record.id,
                  sourceKind: 'book',
                  path: sec.file,
                  title: sec.title,
                  detail,
                })
              }
            }
            return items
          } catch {
            // Fall through to plain listing if book metadata is unreadable.
          }
        }

        try {
          const entries = await source.list()
          const items: NotebookFileDto[] = []
          for (const entry of entries) {
            if (!isRefablePath(entry.path)) continue
            items.push({
              ref: `${record.id}:${entry.path}`,
              sourceId: record.id,
              sourceKind: record.kind,
              path: entry.path,
              title: null,
              detail: null,
            })
          }
          return items
        } catch {
          return []
        }
      }),
    )

    const all = perSource.flat()
    const filtered =
      q.length === 0
        ? all
        : all.filter(
            (item) =>
              item.ref.toLowerCase().includes(q) ||
              (item.title?.toLowerCase().includes(q) ?? false) ||
              (item.detail?.toLowerCase().includes(q) ?? false),
          )
    return c.json(filtered.slice(0, limit))
  })

  app.get('/api/notebooks/:notebookId/search', (c) => {
    const notebook = routeNotebook(deps.db, c)
    if (!notebook) return unknownNotebook(c)
    const q = c.req.query('q') ?? ''

    const roleParams = c.req.queries('role')
    let roles: Role[] | undefined
    if (roleParams && roleParams.length > 0) {
      roles = []
      for (const r of roleParams) {
        if (r !== 'reference' && r !== 'work' && r !== 'progress') {
          return c.json({ error: `Invalid role: ${r}` }, 400)
        }
        roles.push(r)
      }
    }

    const sourceParams = c.req.queries('source')
    const sourceIds = sourceParams && sourceParams.length > 0 ? sourceParams : undefined

    const limitStr = c.req.query('limit')
    let limit: number | undefined
    if (limitStr !== undefined) {
      limit = Number(limitStr)
      if (!Number.isInteger(limit) || limit <= 0) {
        return c.json({ error: 'Limit must be a positive integer' }, 400)
      }
    }

    const hits = search(deps.db, q, {
      notebookId: notebook.id,
      sourceIds,
      roles,
      limit,
    })
    const hitDtos: SearchHitDto[] = hits.map((hit) => ({
      ref: hit.ref,
      sourceId: hit.sourceId,
      path: hit.path,
      startLine: hit.startLine,
      endLine: hit.endLine,
      heading: hit.heading,
      role: hit.role,
      snippet: hit.snippet,
      score: hit.score,
    }))
    return c.json(hitDtos)
  })

  return app
}

// Removes only what this add made: on a lost race the id may belong to someone else's source.
async function addUpload(
  db: DatabaseSync,
  uploadsDir: string,
  notebookId: string,
  id: string,
  name: string,
  text: string,
): Promise<{ error: string; status: 400 | 500 } | null> {
  try {
    assertNewSourceId(db, id, notebookId)
  } catch (err) {
    return { error: message(err), status: 400 }
  }
  let rootPath: string
  try {
    rootPath = await writeUpload(uploadsDir, id, name, text)
  } catch (err) {
    return { error: message(err), status: 400 }
  }
  let source: Source
  try {
    source = await addSource(db, { id, notebookId, kind: 'file', rootPath })
  } catch (err) {
    await removeUpload(uploadsDir, rootPath).catch(() => {})
    return { error: message(err), status: 400 }
  }
  try {
    await indexSource(db, source)
  } catch (err) {
    removeSource(db, id)
    await removeUpload(uploadsDir, rootPath).catch(() => {})
    return { error: `Adding failed: ${message(err)}`, status: 500 }
  }
  return null
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
