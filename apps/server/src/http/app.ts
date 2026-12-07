import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { pickProvider } from '@corvus/provider-core/registry'
import type { ChatProvider } from '@corvus/provider-core/types'
import type {
  ArtifactDto,
  ArtifactSummaryDto,
  AttemptDto,
  ProvenanceDto,
} from '@corvus/shared/artifacts'
import type {
  AnnotationDto,
  AsideDto,
  BlockAnswerDto,
  BookDto,
  BookFixDto,
  BookFlagDto,
  ChapterSplitProposalDto,
  ChapterSplitResultDto,
  CreateAsideResponse,
  ReadingProgressDto,
  TagCountDto,
} from '@corvus/shared/books'
import type {
  ChatEvent,
  CreateThreadRequest,
  MessageDto,
  ThreadDetailDto,
  ThreadDto,
  TurnRequest,
  TurnStreamEvent,
  UpdateThreadRequest,
} from '@corvus/shared/chat'
import type { Role } from '@corvus/shared/common'
import type { ExplorerError, ExplorerSummaryDto } from '@corvus/shared/explorers'
import type {
  CreateNotebookRequest,
  NotebookDto,
  NotebookFileDto,
  StatusDto,
  UpdateNotebookRequest,
} from '@corvus/shared/notebooks'
import type { PodcastCapabilityDto } from '@corvus/shared/podcasts'
import type { ProviderDto } from '@corvus/shared/providers'
import type { SettingsDto, UpdateSettingsRequest } from '@corvus/shared/settings'
import type {
  AddSourceRequest,
  FileDto,
  IndexResultDto,
  ListDto,
  ListEntryDto,
  SearchHitDto,
  SourceDto,
  UploadSourceRequest,
  WebsiteSourceRequest,
  WebsiteSourceResult,
} from '@corvus/shared/sources'
import { serveStatic } from '@hono/node-server/serve-static'
import { type Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { getDeckDueSummary, getNotebookDeckDueSummaries } from '../artifacts/fsrs.ts'
import { addAttempt, deleteArtifact, getArtifact, listArtifacts } from '../artifacts/store.ts'
import { askBlock, proposeBookChapterSplits } from '../books/agent.ts'
import {
  annotationNotebook,
  bookProgress,
  createAnnotation,
  deleteAnnotation,
  listAnnotations,
  listTags,
  MAX_NOTE_LENGTH,
  MAX_QUOTE_LENGTH,
  saveProgress,
  updateAnnotation,
} from '../books/annotations.ts'
import { createAside, listAsides, removeAside } from '../books/asides.ts'
import {
  agentEditOf,
  listBookFlags,
  listEdits,
  listOverrides,
  setFlagStatus,
} from '../books/flags.ts'
import { BOOK_META_FILE, bookBlocks, parseBookMeta, readBook } from '../books/meta.ts'
import { overrideBlock, splitBookChapter, undoOverride } from '../books/overrides.ts'
import type { Message, Thread } from '../chat/threads.ts'
import {
  createThread,
  deleteThread,
  getMessages,
  getThread,
  updateThread,
} from '../chat/threads.ts'
import { runChatTurn } from '../chat/turn.ts'
import { DEFAULT_GEMINI_TTS_MODEL } from '../config.ts'
import {
  boundReport,
  deleteExplorer,
  getExplorer,
  htmlSha256,
  listExplorers,
  MAX_EXPLORER_STATE,
  MAX_REPORT_ERRORS,
  recordReport,
  saveExplorerState,
} from '../explorers.ts'
import { indexSource, SourceRemovedError } from '../index/indexer.ts'
import { search } from '../index/search.ts'
import type { IngestRunner } from '../ingest/pdf.ts'
import { addWebsiteBook, checkSiteUrl } from '../ingest/website.ts'
import { coverUrl, getCover, removeNotebookDir } from '../notebooks/cover.ts'
import type { Notebook } from '../notebooks/notebooks.ts'
import {
  createNotebook,
  deleteNotebook,
  getNotebook,
  listNotebooks,
  renameNotebook,
} from '../notebooks/notebooks.ts'
import { createOverviewService } from '../notebooks/overview.ts'
import type { PodcastRunner } from '../podcasts/runner.ts'
import type { SourceKind, SourceRecord } from '../registry.ts'
import {
  addSource,
  assertNewSourceId,
  deleteSource,
  getSource,
  listSources,
  loadSource,
  removeSource,
} from '../registry.ts'
import {
  getGlobalDefault,
  getNotebookDefault,
  getShowThinking,
  ModelChoiceSchema,
  resolveGlobalDefault,
  resolveNotebookDefault,
  setGlobalDefault,
  setNotebookDefault,
  setShowThinking,
} from '../settings.ts'
import {
  BOOK_ROLES,
  type ExtractorCommand,
  readBookFigure,
  readBookPdf,
  readBookPdfRange,
  renderBookPage,
  statBookPdf,
} from '../sources/books.ts'
import { isEnoent } from '../sources/files.ts'
import { isRefablePath, parseRef, resolveBlock } from '../sources/refs.ts'
import type { Ref, Source, SourceConfig } from '../sources/types.ts'
import { checkUpload, removeUpload, writeUpload } from '../sources/uploads.ts'
import type { Watcher } from '../watch/watcher.ts'
import { flashcardRoutes } from './flashcards.ts'
import { kitCors, localOnly } from './guard.ts'
import { ingestRoutes } from './ingest.ts'
import { notebookHomeRoutes } from './notebook-home.ts'
import { podcastRoutes } from './podcasts.ts'
import { parseByteRange } from './range.ts'
import { sourceEditRoutes } from './source-edits.ts'
import { studyLogRoutes } from './study-log.ts'
import type { TurnRegistry } from './turns.ts'
import { createTurnRegistry } from './turns.ts'

export { parseByteRange }

export type AppDependencies = {
  db: DatabaseSync
  providers: readonly ChatProvider[]
  watchers: Map<string, Watcher>
  startWatcher: (id: string) => Promise<void>
  /** Where uploaded files are copied (`<data dir>/uploads`); without it, uploads are refused. */
  uploadsDir?: string
  /** Where books Corvus keeps live; removing a book deletes its folder. */
  booksDir?: string
  /** Where notebooks' own files (cover images) live; without it, covers are refused. */
  notebooksDir?: string
  webDist?: string
  /** Running chat turns; pass one to cancel them on shutdown. */
  turns?: TurnRegistry
  /** PDF ingest jobs: the data dir they live in and the runner that extracts them. */
  ingest?: { dataDir: string; runner: IngestRunner; extractor?: ExtractorCommand }
  /** Podcast generation runner and capability probe. */
  podcast?: {
    runner: PodcastRunner
    capability: () => Promise<PodcastCapabilityDto>
    ttsModel?: string
  }
}

const SOURCE_ID_RE = /^[a-z0-9][a-z0-9-]*$/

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

function readCount(row: unknown): number {
  if (typeof row === 'object' && row !== null && 'count' in row) {
    const val = (row as Record<string, unknown>).count
    if (typeof val === 'number') {
      return val
    }
  }
  return 0
}

function toMessageDto(m: Message): MessageDto {
  return {
    id: m.id,
    threadId: m.threadId,
    role: m.role,
    content: m.content,
    events: m.events ?? [],
    model: m.model,
    effort: m.effort,
    fastMode: m.fastMode,
    createdAt: m.createdAt,
  }
}

function toThreadDto(thread: Thread, updatedAt: string, running: boolean): ThreadDto {
  return {
    id: thread.id,
    notebookId: thread.notebookId,
    title: thread.title,
    provider: thread.provider,
    model: thread.model,
    effort: thread.effort,
    fastMode: thread.fastMode,
    createdAt: thread.createdAt,
    updatedAt,
    running,
  }
}

/** How long a render report waits for the MCP process to insert its explorer row. */
const REPORT_ROW_WAIT_MS = 3_000

/** The html of a render_explorer tool call, or null for any other event. */
function renderExplorerHtml(event: ChatEvent): string | null {
  if (event.type !== 'tool_call' || event.name !== 'render_explorer') return null
  const input = event.input
  if (typeof input === 'object' && input !== null && 'html' in input) {
    return typeof input.html === 'string' ? input.html : null
  }
  return null
}

/**
 * The most a request body may hold, PDF uploads aside (`MAX_PDF_BYTES`, checked by their own
 * route). The largest real bodies are an uploaded Markdown file (512 KB of text, JSON-escaped)
 * and a chat turn with its passages, far under this.
 */
export const MAX_REQUEST_BYTES = 4 * 1024 * 1024

export function createApp(deps: AppDependencies): Hono {
  const app = new Hono()
  app.use('*', localOnly())
  app.use('/kit/*', kitCors())
  const requestLimit = bodyLimit({
    maxSize: MAX_REQUEST_BYTES,
    onError: (c) =>
      c.json({ error: `Request body is larger than ${MAX_REQUEST_BYTES / 1024 / 1024} MB` }, 413),
  })
  // PDF and cover uploads have their own, larger limits on their routes.
  const ownLimit = (path: string) =>
    path === '/api/ingest' || /^\/api\/notebooks\/[^/]+\/cover$/.test(path)
  app.use('/api/*', (c, next) =>
    c.req.method === 'POST' && ownLimit(c.req.path) ? next() : requestLimit(c, next),
  )

  /** The `:notebookId` of a nested route, or null when there is no such notebook. */
  function routeNotebook(c: Context): Notebook | null {
    return getNotebook(deps.db, c.req.param('notebookId') ?? '')
  }

  function unknownNotebook(c: Context) {
    return c.json({ error: `Notebook not found: ${c.req.param('notebookId') ?? ''}` }, 404)
  }

  function buildNotebookDto(notebook: Notebook): NotebookDto {
    const count = (sql: string) => readCount(deps.db.prepare(sql).get(notebook.id))
    const latest = deps.db
      .prepare(
        `SELECT MAX(at) AS at FROM (
           SELECT MAX(m.created_at) AS at FROM messages m
             JOIN threads t ON t.id = m.thread_id WHERE t.notebook_id = ?1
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
      defaultModel: getNotebookDefault(deps.db, notebook.id),
      coverUrl: coverUrl(notebook.id, getCover(deps.db, notebook.id)),
    }
  }

  let cachedProviders: ProviderDto[] | null = null
  let cacheExpiresAt = 0

  async function getDetectedProviders(): Promise<ProviderDto[]> {
    const now = Date.now()
    if (cachedProviders !== null && now < cacheExpiresAt) {
      return cachedProviders
    }
    const results = await Promise.all(
      deps.providers.map(async (provider) => {
        const detection = await provider.detect()
        const models = await provider.listModels({ probe: detection.available })
        const fastModeReason =
          detection.available && provider.fastModeUnavailable
            ? await provider.fastModeUnavailable()
            : null
        const dto: ProviderDto = {
          id: provider.id,
          label: provider.label,
          available: detection.available,
          detail: detection.detail,
          models: [...models],
        }
        if (provider.complete) dto.images = true
        if (fastModeReason) {
          dto.fastModeUnavailable = fastModeReason
        }
        return dto
      }),
    )
    cachedProviders = results
    cacheExpiresAt = now + 60_000
    return results
  }

  /** Most uncommitted paths a source DTO lists; `uncommitted` still counts them all. */
  const SOURCE_CHANGES_LIMIT = 500

  async function buildSourceDto(record: SourceRecord): Promise<SourceDto> {
    const filesRow = deps.db
      .prepare('SELECT COUNT(DISTINCT path) AS count FROM chunks WHERE source_id = ?')
      .get(record.id)
    const chunksRow = deps.db
      .prepare('SELECT COUNT(*) AS count FROM chunks WHERE source_id = ?')
      .get(record.id)

    const files = readCount(filesRow)
    const chunks = readCount(chunksRow)

    let gitInfo: SourceDto['git'] = null
    if (record.kind === 'git') {
      try {
        const source = await loadSource(deps.db, record.id)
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
        const [entry] = await (await loadSource(deps.db, record.id)).list()
        fileInfo = entry ? { path: entry.path, bytes: entry.size } : null
      } catch {
        fileInfo = null
      }
    }

    let bookInfo: SourceDto['book'] = null
    if (record.kind === 'book') {
      try {
        const book = await readBook(await loadSource(deps.db, record.id))
        bookInfo = {
          title: book.title,
          chapters: book.chapters.map((ch) => ({ id: ch.id, title: ch.title })),
        }
      } catch {
        bookInfo = null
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
      watching: deps.watchers.has(record.id),
      editable: (record.kind === 'git' || record.kind === 'folder') && !record.config.readOnly,
    }
  }

  const turns = deps.turns ?? createTurnRegistry()
  /** threadId → (render_explorer tool_call id → sha256 of its html), for running turns. */
  const explorerCalls = new Map<string, Map<string, string>>()

  /** Streams a running turn's events (backlog first) until it ends or the client leaves. */
  function streamTurnEvents(c: Context, threadId: string) {
    return streamSSE(c, async (stream) => {
      let writing: Promise<void> = Promise.resolve()
      const write = (event: TurnStreamEvent) => {
        writing = writing
          .then(() => stream.writeSSE({ data: JSON.stringify(event) }))
          .catch(() => {
            // The client went away; the turn carries on.
          })
      }
      const subscription = turns.subscribe(threadId, write)
      if (!subscription) return
      for (const event of subscription.backlog) write(event)
      const left = new Promise<void>((resolve) => stream.onAbort(resolve))
      await Promise.race([subscription.finished, left])
      subscription.unsubscribe()
      await writing
    })
  }

  // 0. Notebooks
  app.get('/api/notebooks', (c) => {
    const notebooks = listNotebooks(deps.db).map(buildNotebookDto)
    notebooks.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return c.json(notebooks)
  })

  const CreateNotebookSchema = z.object({
    name: z.string().trim().min(1, 'A notebook needs a name').max(80, 'Name is too long'),
    id: z.string().regex(SOURCE_ID_RE, 'Invalid notebook id').optional(),
  })

  app.post('/api/notebooks', async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = CreateNotebookSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' }, 400)
    }
    const reqData: CreateNotebookRequest = parsed.data
    try {
      return c.json(buildNotebookDto(createNotebook(deps.db, reqData)), 201)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  const UpdateNotebookSchema = z
    .object({
      name: z
        .string()
        .trim()
        .min(1, 'A notebook needs a name')
        .max(80, 'Name is too long')
        .optional(),
      defaultModel: ModelChoiceSchema.nullable().optional(),
    })
    .refine((b) => b.name !== undefined || b.defaultModel !== undefined, {
      message: 'Expected a name or a defaultModel',
    })

  app.patch('/api/notebooks/:notebookId', async (c) => {
    if (!routeNotebook(c)) return unknownNotebook(c)
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = UpdateNotebookSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request body' }, 400)
    }
    const reqData: UpdateNotebookRequest = parsed.data
    const id = c.req.param('notebookId')
    if (reqData.defaultModel !== undefined) setNotebookDefault(deps.db, id, reqData.defaultModel)
    const updated =
      reqData.name !== undefined ? renameNotebook(deps.db, id, reqData.name) : routeNotebook(c)
    return updated ? c.json(buildNotebookDto(updated)) : unknownNotebook(c)
  })

  app.delete('/api/notebooks/:notebookId', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const sources = listSources(deps.db, notebook.id)
    if (sources.some((s) => s.kind === 'file') && !deps.uploadsDir) {
      return c.json({ error: 'Uploads are not available on this server' }, 503)
    }
    if (sources.some((s) => s.kind === 'book') && !deps.booksDir) {
      return c.json({ error: 'Books are not available on this server' }, 503)
    }
    for (const thread of deps.db
      .prepare('SELECT id FROM threads WHERE notebook_id = ?')
      .all(notebook.id)) {
      turns.cancel(String(thread.id))
    }
    for (const source of sources) {
      const watcher = deps.watchers.get(source.id)
      if (watcher) {
        await watcher.close()
        deps.watchers.delete(source.id)
      }
    }
    try {
      await deleteNotebook(deps.db, notebook.id, {
        uploadsDir: deps.uploadsDir ?? '',
        booksDir: deps.booksDir ?? '',
      })
      if (deps.notebooksDir) await removeNotebookDir(deps.notebooksDir, notebook.id)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
    return c.json({ ok: true })
  })

  const podcastCapability: () => Promise<PodcastCapabilityDto> =
    deps.podcast?.capability ??
    (async () => ({
      available: false,
      reason: 'Podcast generation is not configured on this server',
    }))

  // 1. GET /api/notebooks/:notebookId/status
  app.get('/api/notebooks/:notebookId/status', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const sources = listSources(deps.db, notebook.id)
    const sourceDtos = await Promise.all(sources.map((s) => buildSourceDto(s)))
    const providers = await getDetectedProviders()
    const podcast = await podcastCapability()
    const status: StatusDto = {
      sources: sourceDtos,
      providers,
      defaultModel: resolveNotebookDefault(deps.db, notebook.id, providers),
      capabilities: { podcast },
    }
    return c.json(status)
  })

  // GET and PUT /api/settings: the global default model (M19)
  async function buildSettingsDto(): Promise<SettingsDto> {
    return {
      defaultModel: getGlobalDefault(deps.db),
      resolved: resolveGlobalDefault(deps.db, await getDetectedProviders()),
      showThinking: getShowThinking(deps.db),
    }
  }

  app.get('/api/settings', async (c) => c.json(await buildSettingsDto()))

  const UpdateSettingsSchema = z
    .object({
      defaultModel: ModelChoiceSchema.nullable().optional(),
      showThinking: z.boolean().optional(),
    })
    .refine((v) => v.defaultModel !== undefined || v.showThinking !== undefined)

  app.put('/api/settings', async (c) => {
    const parsed = UpdateSettingsSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) {
      return c.json(
        {
          error:
            'Expected {"defaultModel"?: {provider, model, effort, fastMode} | null, "showThinking"?: boolean}',
        },
        400,
      )
    }
    const reqData: UpdateSettingsRequest = parsed.data
    if (reqData.defaultModel !== undefined) setGlobalDefault(deps.db, reqData.defaultModel)
    if (reqData.showThinking !== undefined) setShowThinking(deps.db, reqData.showThinking)
    return c.json(await buildSettingsDto())
  })

  // 2. GET /api/providers
  app.get('/api/providers', async (c) => {
    const providers = await getDetectedProviders()
    return c.json(providers)
  })

  // 3. Sources: GET, POST, DELETE, POST /:id/index
  app.get('/api/notebooks/:notebookId/sources', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const sources = listSources(deps.db, notebook.id)
    const sourceDtos = await Promise.all(sources.map((s) => buildSourceDto(s)))
    return c.json(sourceDtos)
  })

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

  app.post('/api/notebooks/:notebookId/sources', async (c) => {
    const notebook = routeNotebook(c)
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
    // The path is typed in a browser that may be on another machine, so a relative path would
    // silently resolve against the server's working directory. Accept absolute or ~/ paths.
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
      // Don't leave a half-registered source behind.
      removeSource(deps.db, reqData.id)
      return c.json(
        { error: `Indexing failed: ${err instanceof Error ? err.message : String(err)}` },
        500,
      )
    }

    try {
      await deps.startWatcher(reqData.id)
    } catch {
      // Continue even if watcher start failed
    }

    const record = getSource(deps.db, reqData.id)
    if (!record) {
      return c.json({ error: 'Source registered but not found' }, 500)
    }

    const sourceDto = await buildSourceDto(record)
    return c.json(sourceDto, 201)
  })

  const UploadSourceSchema = z.object({
    id: z.string().regex(SOURCE_ID_RE, 'Invalid source id'),
    name: z.string().min(1, 'File name is required'),
    text: z.string(),
  })

  // An uploaded Markdown file becomes a source of kind 'file' holding Corvus's copy.
  app.post('/api/notebooks/:notebookId/sources/upload', async (c) => {
    const notebook = routeNotebook(c)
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
    try {
      assertNewSourceId(deps.db, reqData.id, notebook.id)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }

    let rootPath: string
    try {
      rootPath = await writeUpload(uploadsDir, reqData.id, check.name, reqData.text)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }

    try {
      const source = await addSource(deps.db, {
        id: reqData.id,
        notebookId: notebook.id,
        kind: 'file',
        rootPath,
      })
      await indexSource(deps.db, source)
    } catch (err) {
      // Leave neither a half-registered source nor an orphaned copy behind.
      removeSource(deps.db, reqData.id)
      await removeUpload(uploadsDir, rootPath).catch(() => {})
      return c.json(
        { error: `Adding failed: ${err instanceof Error ? err.message : String(err)}` },
        500,
      )
    }

    const record = getSource(deps.db, reqData.id)
    if (!record) {
      return c.json({ error: 'Source registered but not found' }, 500)
    }
    return c.json(await buildSourceDto(record), 201)
  })

  const WebsiteSourceSchema = z.object({
    id: z.string().regex(SOURCE_ID_RE, 'Invalid source id'),
    url: z.string().min(1, 'A URL is required').max(2000),
    title: z.string().max(300).optional(),
  })

  // A website becomes a book: its pages are fetched, turned into Markdown and split.
  app.post('/api/notebooks/:notebookId/sources/website', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const dataDir = deps.ingest?.dataDir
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
      source: await buildSourceDto(record),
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
    const watcher = deps.watchers.get(id)
    if (watcher) {
      await watcher.close()
      deps.watchers.delete(id)
    }
    if (record.kind === 'file' && !deps.uploadsDir) {
      return c.json({ error: 'Uploads are not available on this server' }, 503)
    }
    if (record.kind === 'book' && !deps.booksDir) {
      return c.json({ error: 'Books are not available on this server' }, 503)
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
      // Removed while (or just before) it was being indexed.
      if (err instanceof SourceRemovedError || !getSource(deps.db, id)) {
        return c.json({ error: `Source ${id} was removed` }, 409)
      }
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  // 4. GET /api/files?ref=
  app.get('/api/notebooks/:notebookId/books/:id', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const book: BookDto = await readBook(await loadSource(deps.db, id))
      return c.json(book)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.get('/api/notebooks/:notebookId/books/:id/asides', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const asides: AsideDto[] = await listAsides(deps.db, id, c.req.query('chapter') || undefined)
      return c.json(asides)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  const CreateAsideSchema = z.object({
    at: z.string().trim().min(1).max(500),
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(20_000),
    kind: z.enum(['explain', 'update']).optional(),
    explorerId: z.string().min(1).nullish(),
    sourceThreadId: z.string().min(1).nullish(),
  })

  app.post('/api/notebooks/:notebookId/books/:id/asides', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = CreateAsideSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    try {
      const created: CreateAsideResponse = await createAside(deps.db, id, {
        ...parsed.data,
        by: 'corvus',
      })
      return c.json(created, 201)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  const TagsSchema = z.array(z.string().max(80)).max(40)
  const CreateAnnotationSchema = z.object({
    sourceId: z.string().min(1),
    block: z.string().regex(/^b[0-9a-f]{6,}$/),
    quote: z
      .string()
      .max(MAX_QUOTE_LENGTH * 2)
      .nullish(),
    tags: TagsSchema.optional(),
    note: z.string().max(MAX_NOTE_LENGTH).optional(),
  })
  const UpdateAnnotationSchema = z.object({
    quote: z
      .string()
      .max(MAX_QUOTE_LENGTH * 2)
      .nullish(),
    tags: TagsSchema.optional(),
    note: z.string().max(MAX_NOTE_LENGTH).optional(),
  })

  async function readBody(c: Context): Promise<unknown> {
    try {
      return await c.req.json()
    } catch {
      return undefined
    }
  }

  app.get('/api/notebooks/:notebookId/annotations', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const annotations: AnnotationDto[] = await listAnnotations(deps.db, notebook.id, {
      sourceId: c.req.query('source') || undefined,
      chapter: c.req.query('chapter') || undefined,
      path: c.req.query('path') || undefined,
      tag: c.req.query('tag') || undefined,
    })
    return c.json(annotations)
  })

  app.get('/api/notebooks/:notebookId/annotations/tags', (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const tags: TagCountDto[] = listTags(deps.db, notebook.id)
    return c.json(tags)
  })

  app.post('/api/notebooks/:notebookId/annotations', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const parsed = CreateAnnotationSchema.safeParse(await readBody(c))
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    try {
      const created: AnnotationDto = await createAnnotation(deps.db, notebook.id, parsed.data)
      return c.json(created, 201)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.patch('/api/annotations/:id', async (c) => {
    const id = c.req.param('id')
    const notebookId = annotationNotebook(deps.db, id)
    if (!notebookId) return c.json({ error: `Annotation not found: ${id}` }, 404)
    const parsed = UpdateAnnotationSchema.safeParse(await readBody(c))
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    updateAnnotation(deps.db, id, parsed.data)
    const [updated] = await listAnnotations(deps.db, notebookId, { id })
    return c.json(updated)
  })

  app.delete('/api/annotations/:id', (c) => {
    if (!deleteAnnotation(deps.db, c.req.param('id'))) {
      return c.json({ error: `Annotation not found: ${c.req.param('id')}` }, 404)
    }
    return c.json({ ok: true })
  })

  const SaveProgressSchema = z.object({
    file: z.string().min(1).max(500),
    scrollY: z.number().min(0).max(10_000_000).optional(),
    block: z
      .string()
      .regex(/^b[0-9a-f]{6,}$/)
      .nullish(),
  })

  app.get('/api/notebooks/:notebookId/books/:id/progress', (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const progress: ReadingProgressDto[] = bookProgress(deps.db, id)
    return c.json(progress)
  })

  app.put('/api/notebooks/:notebookId/books/:id/progress/:chapter', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const chapter = c.req.param('chapter')
    const parsed = SaveProgressSchema.safeParse(await readBody(c))
    if (!parsed.success || !parsed.data.file.startsWith(`${chapter}/`)) {
      return c.json(
        { error: parsed.error?.issues[0]?.message ?? 'file is not in that chapter' },
        400,
      )
    }
    const saved: ReadingProgressDto = saveProgress(deps.db, notebook.id, id, chapter, parsed.data)
    return c.json(saved)
  })

  app.delete('/api/asides/:id', (c) => {
    if (!removeAside(deps.db, c.req.param('id'))) {
      return c.json({ error: `Aside not found: ${c.req.param('id')}` }, 404)
    }
    return c.json({ ok: true })
  })

  app.get('/api/notebooks/:notebookId/books/:id/flags', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const blocks = await bookBlocks(await loadSource(deps.db, id))
      const edits = listEdits(deps.db, id).filter((e) => e.status === 'accepted')
      const flags: BookFlagDto[] = listBookFlags(deps.db, id, {
        chapter: c.req.query('chapter') || undefined,
      }).map((f) => {
        const block = f.blockId ? blocks.get(f.blockId) : undefined
        return {
          id: f.id,
          chapter: f.chapter,
          block: f.blockId,
          file: block?.file ?? null,
          kind: f.kind,
          reason: f.reason,
          pdfPage: f.pdfPage,
          image: f.image,
          status: f.status,
          stale: f.blockHash !== null && block?.hash !== f.blockHash,
          agentEdit: agentEditOf(edits, f.chapter, f.pdfPage),
        }
      })
      return c.json(flags)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/flags/:flagId', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const body = z
      .object({ status: z.enum(['open', 'accepted']) })
      .safeParse(await c.req.json().catch(() => null))
    if (!body.success) return c.json({ error: 'Expected {"status": "open" | "accepted"}' }, 400)
    try {
      const flag = setFlagStatus(deps.db, id, c.req.param('flagId'), body.data.status)
      return c.json({ id: flag.id, status: flag.status })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/blocks/:block/fix', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    if (!deps.booksDir) return c.json({ error: 'Books are not set up on this server' }, 500)
    const body = z
      .object({ text: z.string().max(200_000), joinAbove: z.boolean().optional() })
      .safeParse(await c.req.json().catch(() => null))
    if (!body.success) {
      return c.json({ error: 'Expected {"text": "...", "joinAbove"?: boolean}' }, 400)
    }
    try {
      const result = await overrideBlock(deps.db, {
        bookId: id,
        blockId: c.req.param('block'),
        text: body.data.text,
        booksDir: deps.booksDir,
        joinAbove: body.data.joinAbove,
      })
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.get('/api/notebooks/:notebookId/books/:id/fixes', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const blocks = await bookBlocks(await loadSource(deps.db, id))
      const fixes: BookFixDto[] = listOverrides(
        deps.db,
        id,
        c.req.query('chapter') || undefined,
      ).map((o) => ({
        id: o.id,
        chapter: o.chapter,
        block: o.blockId,
        file: blocks.get(o.blockId)?.file ?? null,
        createdAt: o.createdAt,
      }))
      return c.json(fixes)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 500)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/fixes/:fixId/undo', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    if (!deps.booksDir) return c.json({ error: 'Books are not set up on this server' }, 500)
    try {
      const result = await undoOverride(deps.db, {
        bookId: id,
        overrideId: c.req.param('fixId'),
        booksDir: deps.booksDir,
      })
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/blocks/:block/ask', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const body = z
      .object({ provider: z.string().optional(), model: z.string().optional() })
      .safeParse(await c.req.json().catch(() => ({})))
    if (!body.success)
      return c.json({ error: 'Expected {"provider"?: "...", "model"?: "..."}' }, 400)
    const seeing = deps.providers.filter((p) => p.complete)
    let provider: ChatProvider | undefined
    let model = body.data.model
    if (body.data.provider) {
      provider = seeing.find((p) => p.id === body.data.provider)
      if (!provider) {
        return c.json({ error: `Provider '${body.data.provider}' can't take page images` }, 400)
      }
    } else {
      // The notebook's default when it takes images (M19), else the first that does.
      const choice = resolveNotebookDefault(
        deps.db,
        notebook.id,
        await getDetectedProviders(),
      )?.choice
      provider = seeing.find((p) => p.id === choice?.provider)
      if (provider) model ??= choice?.model
      else {
        try {
          provider = await pickProvider(seeing)
        } catch {
          return c.json({ error: 'No provider that takes page images is available' }, 400)
        }
      }
    }
    try {
      const answer = await askBlock(deps.db, {
        bookId: id,
        blockId: c.req.param('block'),
        provider,
        model: model && model !== 'default' ? model : undefined,
      })
      const dto: BlockAnswerDto = {
        ok: answer.ok,
        reasons: answer.reasons,
        changed: answer.changed,
        text: answer.text,
      }
      return c.json(dto)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/notebooks/:notebookId/books/:id/chapters/:chapter/splits/propose', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const body = z
      .object({ provider: z.string().optional(), model: z.string().optional() })
      .safeParse(await c.req.json().catch(() => ({})))
    if (!body.success) {
      return c.json({ error: 'Expected {"provider"?: "...", "model"?: "..."}' }, 400)
    }
    const capable = deps.providers.filter((p) => p.complete)
    let provider: ChatProvider | undefined
    let model = body.data.model
    if (body.data.provider) {
      provider = capable.find((p) => p.id === body.data.provider)
      if (!provider) {
        return c.json(
          { error: `Provider '${body.data.provider}' doesn't support one-shot completions` },
          400,
        )
      }
    } else {
      const choice = resolveNotebookDefault(
        deps.db,
        notebook.id,
        await getDetectedProviders(),
      )?.choice
      provider = capable.find((p) => p.id === choice?.provider)
      if (provider) model ??= choice?.model
      else {
        try {
          provider = await pickProvider(capable)
        } catch {
          return c.json({ error: 'No provider supporting one-shot completions is available' }, 400)
        }
      }
    }
    try {
      const proposal = await proposeBookChapterSplits(deps.db, {
        bookId: id,
        chapter: c.req.param('chapter'),
        provider,
        model: model && model !== 'default' ? model : undefined,
      })
      const dto: ChapterSplitProposalDto = {
        splits: proposal.splits,
        model: proposal.model,
        costUsd: proposal.costUsd,
      }
      return c.json(dto)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  const ApplySplitsSchema = z.object({
    splits: z
      .array(
        z.object({
          block: z.string().regex(/^b[0-9a-f]{6,}$/),
          title: z.string().trim().min(1).max(200),
        }),
      )
      .max(200),
  })

  app.post('/api/notebooks/:notebookId/books/:id/chapters/:chapter/splits', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    if (!deps.booksDir) return c.json({ error: 'Books are not set up on this server' }, 500)
    const parsed = ApplySplitsSchema.safeParse(await readBody(c))
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? 'Expected {"splits": [{"block", "title"}]}' },
        400,
      )
    }
    try {
      const result: ChapterSplitResultDto = await splitBookChapter(deps.db, {
        bookId: id,
        chapter: c.req.param('chapter'),
        splits: parsed.data.splits,
        booksDir: deps.booksDir,
      })
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.on(['GET', 'HEAD'], '/api/notebooks/:notebookId/books/:id/pdf', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    try {
      const meta = parseBookMeta(await (await loadSource(deps.db, id)).read(BOOK_META_FILE))
      const pdfFile = meta.origin?.kind === 'pdf' ? meta.origin.file : null
      if (!pdfFile) return c.json({ error: `No PDF for ${id}` }, 404)
      const { size } = await statBookPdf(record.rootPath, pdfFile)
      const baseHeaders = {
        'Content-Type': 'application/pdf',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'private, max-age=86400',
      }
      const rangeHeader = c.req.header('range')
      if (rangeHeader) {
        const parsed = parseByteRange(rangeHeader, size)
        if (parsed === 'unsatisfiable') {
          return c.body(null, 416, {
            'Content-Range': `bytes */${size}`,
            'Accept-Ranges': 'bytes',
          })
        }
        if (parsed) {
          const { start, end } = parsed
          const length = end - start + 1
          const headers = {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Length': String(length),
          }
          if (c.req.method === 'HEAD') return c.body(null, 206, headers)
          const slice = await readBookPdfRange(record.rootPath, pdfFile, start, end)
          return c.body(new Uint8Array(slice), 206, headers)
        }
      }
      const headers = { ...baseHeaders, 'Content-Length': String(size) }
      if (c.req.method === 'HEAD') return c.body(null, 200, headers)
      const data = await readBookPdf(record.rootPath, pdfFile)
      return c.body(new Uint8Array(data), 200, headers)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404)
    }
  })

  app.get('/api/notebooks/:notebookId/books/:id/pages/:page', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id')
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const page = Number(c.req.param('page').replace(/\.png$/, ''))
    try {
      const meta = parseBookMeta(await (await loadSource(deps.db, id)).read(BOOK_META_FILE))
      const pdfFile = meta.origin?.kind === 'pdf' ? meta.origin.file : null
      if (!pdfFile) return c.json({ error: `No page ${page} in ${id}` }, 404)
      const image = await renderBookPage(record.rootPath, pdfFile, page, deps.ingest?.extractor)
      return c.body(new Uint8Array(image), 200, {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, max-age=86400',
      })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404)
    }
  })

  // A book's figures (assets/) and its flags' page images (flags/).
  const bookFile = async (c: Context) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const id = c.req.param('id') ?? ''
    const record = getSource(deps.db, id)
    if (record?.kind !== 'book' || record.notebookId !== notebook.id) {
      return c.json({ error: `Unknown book: ${id}` }, 404)
    }
    const prefix = `/api/notebooks/${encodeURIComponent(notebook.id)}/books/${encodeURIComponent(id)}/`
    let path: string
    try {
      path = decodeURIComponent(c.req.path.slice(prefix.length))
    } catch {
      return c.json({ error: 'Bad path' }, 400)
    }
    try {
      const figure = await readBookFigure(record.rootPath, path)
      return c.body(new Uint8Array(figure.data), 200, {
        'Content-Type': figure.type,
        'Cache-Control': 'private, max-age=3600',
      })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 404)
    }
  }
  app.get('/api/notebooks/:notebookId/books/:id/assets/*', bookFile)
  app.get('/api/notebooks/:notebookId/books/:id/flags/*', bookFile)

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

  // 5. GET /api/list?ref=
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

  // 5b. GET /api/notebooks/:notebookId/files?q=&limit=
  app.get('/api/notebooks/:notebookId/files', async (c) => {
    const notebook = routeNotebook(c)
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

  // 6. GET /api/search?q=&role=&source=&limit=
  app.get('/api/notebooks/:notebookId/search', (c) => {
    const notebook = routeNotebook(c)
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

  // 7. Threads: GET, POST, GET :id, DELETE :id
  app.get('/api/notebooks/:notebookId/threads', (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const limitStr = c.req.query('limit')
    let limit: number | undefined
    if (limitStr !== undefined) {
      limit = Number(limitStr)
      if (!Number.isInteger(limit) || limit <= 0) {
        return c.json({ error: 'Limit must be a positive integer' }, 400)
      }
    }

    const sql = `
      SELECT
        t.id,
        t.notebook_id,
        t.title,
        t.provider,
        t.model,
        t.effort,
        t.fast_mode,
        t.created_at,
        COALESCE(MAX(m.created_at), t.created_at) AS updated_at
      FROM threads t
      LEFT JOIN messages m ON m.thread_id = t.id
      WHERE t.notebook_id = ?
      GROUP BY t.id
      ORDER BY updated_at DESC
      ${limit !== undefined ? 'LIMIT ?' : ''}
    `
    const rows =
      limit !== undefined
        ? deps.db.prepare(sql).all(notebook.id, limit)
        : deps.db.prepare(sql).all(notebook.id)
    const threads: ThreadDto[] = rows.map((row) => {
      const r = row as Record<string, unknown>
      return {
        id: String(r.id),
        notebookId: String(r.notebook_id),
        title: r.title !== null && r.title !== undefined ? String(r.title) : null,
        provider: r.provider !== null && r.provider !== undefined ? String(r.provider) : null,
        model: r.model !== null && r.model !== undefined ? String(r.model) : null,
        effort: r.effort !== null && r.effort !== undefined ? String(r.effort) : null,
        fastMode: r.fast_mode === 1 || r.fast_mode === true,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        running: turns.isActive(String(r.id)),
      }
    })
    return c.json(threads)
  })

  const CreateThreadSchema = z.object({
    provider: z.string().optional(),
    model: z.string().optional(),
    effort: z.string().optional(),
    fastMode: z.boolean().optional(),
  })

  app.post('/api/notebooks/:notebookId/threads', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    let body: unknown = {}
    try {
      const text = await c.req.text()
      if (text.trim().length > 0) {
        body = JSON.parse(text)
      }
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }

    const parseResult = CreateThreadSchema.safeParse(body)
    if (!parseResult.success) {
      return c.json({ error: parseResult.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }

    let reqData: CreateThreadRequest = parseResult.data
    if (!reqData.provider) {
      // Without a provider, a new chat starts on the notebook's resolved default (M19).
      const resolved = resolveNotebookDefault(deps.db, notebook.id, await getDetectedProviders())
      if (resolved) reqData = { ...resolved.choice, ...reqData, provider: resolved.choice.provider }
    }
    let chosenProvider: ChatProvider | undefined
    if (reqData.provider) {
      chosenProvider = deps.providers.find((p) => p.id === reqData.provider)
      if (!chosenProvider) {
        return c.json({ error: `Unknown chat provider '${reqData.provider}'` }, 400)
      }
    } else {
      try {
        chosenProvider = await pickProvider(deps.providers)
      } catch {
        chosenProvider = deps.providers[0]
      }
    }

    const models = chosenProvider ? await chosenProvider.listModels() : []
    if (reqData.model !== undefined) {
      if (!models.some((m) => m.id === reqData.model)) {
        return c.json({ error: `Invalid model: ${reqData.model}` }, 400)
      }
    }

    const effectiveModelId = reqData.model ?? 'default'
    const effectiveModel = models.find((m) => m.id === effectiveModelId)

    if (reqData.effort !== undefined && reqData.effort !== 'default') {
      const allowedEfforts = effectiveModel?.efforts ?? []
      if (!allowedEfforts.includes(reqData.effort)) {
        return c.json(
          { error: `Invalid effort '${reqData.effort}' for model '${effectiveModelId}'` },
          400,
        )
      }
    }

    if (reqData.fastMode === true) {
      if (!effectiveModel?.fastMode) {
        return c.json({ error: `Model '${effectiveModelId}' does not support fast mode` }, 400)
      }
      const blockedReason = chosenProvider?.fastModeUnavailable
        ? await chosenProvider.fastModeUnavailable()
        : null
      if (blockedReason) {
        return c.json({ error: `Fast mode is unavailable: ${blockedReason}` }, 400)
      }
    }

    const savedModel = reqData.model === 'default' ? null : (reqData.model ?? null)
    const savedEffort = reqData.effort === 'default' ? null : (reqData.effort ?? null)
    const savedFastMode = reqData.fastMode ?? false
    const thread = createThread(deps.db, {
      notebookId: notebook.id,
      provider: reqData.provider,
      model: savedModel,
      effort: savedEffort,
      fastMode: savedFastMode,
    })
    return c.json(toThreadDto(thread, thread.createdAt, false), 201)
  })

  app.get('/api/threads/:id', (c) => {
    const id = c.req.param('id')
    const thread = getThread(deps.db, id)
    if (!thread) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }
    const messages = getMessages(deps.db, id)
    const messageDtos = messages.map(toMessageDto)
    const lastMsg = messageDtos[messageDtos.length - 1]
    const updatedAt = lastMsg ? lastMsg.createdAt : thread.createdAt
    const threadDto = toThreadDto(thread, updatedAt, turns.isActive(thread.id))
    const detail: ThreadDetailDto = {
      thread: threadDto,
      messages: messageDtos,
    }
    return c.json(detail)
  })

  const UpdateThreadSchema = z.object({
    title: z.string().trim().min(1, 'Title cannot be empty').max(200, 'Title is too long'),
  })

  app.patch('/api/threads/:id', async (c) => {
    const id = c.req.param('id')
    const existing = getThread(deps.db, id)
    if (!existing) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = UpdateThreadSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    const reqData: UpdateThreadRequest = parsed.data
    const updated = updateThread(deps.db, id, { title: reqData.title })
    if (!updated) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }
    const messages = getMessages(deps.db, id)
    const lastMsg = messages[messages.length - 1]
    return c.json(
      toThreadDto(
        updated,
        lastMsg ? lastMsg.createdAt : updated.createdAt,
        turns.isActive(updated.id),
      ),
    )
  })

  app.delete('/api/threads/:id', (c) => {
    const id = c.req.param('id')
    const thread = getThread(deps.db, id)
    if (!thread) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }
    turns.cancel(id)
    deleteThread(deps.db, id)
    return c.json({ ok: true })
  })

  // 8. POST /api/threads/:id/turn (TurnRequest) → SSE
  const TurnRequestSchema = z.object({
    text: z.string().min(1, 'Text cannot be empty'),
    provider: z.string().optional(),
    model: z.string().optional(),
    effort: z.string().optional(),
    fastMode: z.boolean().optional(),
    retry: z.boolean().optional(),
    reading: z
      .object({
        bookId: z.string().min(1),
        chapter: z.string().min(1),
        section: z.string().nullish(),
        block: z.string().nullish(),
      })
      .optional(),
    review: z
      .object({
        artifactId: z.string().min(1),
        item: z.number().int().min(0).nullish(),
        answer: z.number().int().min(0).nullish(),
        revealed: z.boolean().optional(),
      })
      .optional(),
  })

  app.post('/api/threads/:id/turn', async (c) => {
    const id = c.req.param('id')
    const thread = getThread(deps.db, id)
    if (!thread) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }

    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }

    const parseResult = TurnRequestSchema.safeParse(body)
    if (!parseResult.success) {
      return c.json({ error: parseResult.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }

    if (turns.isActive(id)) {
      return c.json({ error: `A turn is already in progress for thread: ${id}` }, 409)
    }

    const turnReq: TurnRequest = parseResult.data
    let provider: ChatProvider
    try {
      provider = await pickProvider(
        deps.providers,
        turnReq.provider ?? thread.provider ?? undefined,
      )
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }

    const switchingProvider = thread.provider !== null && thread.provider !== provider.id
    const models = await provider.listModels()
    if (turnReq.model !== undefined) {
      if (!models.some((m) => m.id === turnReq.model)) {
        return c.json(
          { error: `Invalid model '${turnReq.model}' for provider '${provider.id}'` },
          400,
        )
      }
    }

    const effectiveModelId = switchingProvider
      ? (turnReq.model ?? 'default')
      : (turnReq.model ?? thread.model ?? 'default')
    const effectiveModel = models.find((m) => m.id === effectiveModelId)

    if (turnReq.effort !== undefined && turnReq.effort !== 'default') {
      const allowedEfforts = effectiveModel?.efforts ?? []
      if (!allowedEfforts.includes(turnReq.effort)) {
        return c.json(
          { error: `Invalid effort '${turnReq.effort}' for model '${effectiveModelId}'` },
          400,
        )
      }
    }

    const targetFastMode = switchingProvider
      ? (turnReq.fastMode ?? false)
      : (turnReq.fastMode ?? thread.fastMode)
    if (targetFastMode) {
      if (!effectiveModel?.fastMode) {
        return c.json({ error: `Model '${effectiveModelId}' does not support fast mode` }, 400)
      }
      const blockedReason = provider.fastModeUnavailable
        ? await provider.fastModeUnavailable()
        : null
      if (blockedReason) {
        return c.json({ error: `Fast mode is unavailable: ${blockedReason}` }, 400)
      }
    }

    const threadUpdates: Parameters<typeof updateThread>[2] = {}
    if (switchingProvider) {
      threadUpdates.provider = provider.id
      threadUpdates.providerSession = null
      threadUpdates.model =
        turnReq.model !== undefined ? (turnReq.model === 'default' ? null : turnReq.model) : null
      threadUpdates.effort =
        turnReq.effort !== undefined ? (turnReq.effort === 'default' ? null : turnReq.effort) : null
      threadUpdates.fastMode = turnReq.fastMode ?? false
    } else {
      if (turnReq.model !== undefined) {
        threadUpdates.model = turnReq.model === 'default' ? null : turnReq.model
      }
      if (turnReq.effort !== undefined) {
        threadUpdates.effort = turnReq.effort === 'default' ? null : turnReq.effort
      }
      if (turnReq.fastMode !== undefined) {
        threadUpdates.fastMode = turnReq.fastMode
      }
    }
    if (Object.keys(threadUpdates).length > 0) {
      updateThread(deps.db, id, threadUpdates)
    }

    const started = turns.start(id, async (emit, signal) => {
      // render_explorer calls of this turn, so the browser's render report finds its row.
      const calls = new Map<string, string>()
      explorerCalls.set(id, calls)
      try {
        await runChatTurn(deps.db, provider, id, turnReq.text, {
          model: switchingProvider ? (turnReq.model ?? 'default') : turnReq.model,
          effort: switchingProvider ? (turnReq.effort ?? 'default') : turnReq.effort,
          fastMode: targetFastMode,
          viewer: 'web',
          retry: turnReq.retry,
          reading: turnReq.reading,
          review: turnReq.review,
          signal,
          onUserMessage: (m) => emit({ type: 'user_message', message: toMessageDto(m) }),
          onEvent: (e) => {
            const html = renderExplorerHtml(e)
            if (e.type === 'tool_call' && html !== null) calls.set(e.id, htmlSha256(html))
            emit({ type: 'event', event: e })
          },
          onAssistantMessage: (m) => emit({ type: 'assistant_message', message: toMessageDto(m) }),
        })
      } finally {
        explorerCalls.delete(id)
      }
    })
    if (!started) {
      return c.json({ error: `A turn is already in progress for thread: ${id}` }, 409)
    }
    return streamTurnEvents(c, id)
  })

  // Reattach to a running turn: replays its events so far, then streams the rest.
  app.get('/api/threads/:id/turn', (c) => {
    const id = c.req.param('id')
    if (!getThread(deps.db, id)) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }
    if (!turns.isActive(id)) {
      return c.json({ error: `No turn is running for thread: ${id}` }, 404)
    }
    return streamTurnEvents(c, id)
  })

  // Built explorers. The browser reports how a render_explorer call rendered while
  // the turn runs; the tool, in the MCP process, waits for that report on the row.
  const ExplorerReportSchema = z.object({
    toolCallId: z.string().min(1).max(200),
    status: z.enum(['ok', 'errors', 'empty']),
    errors: z
      .array(
        z.object({
          kind: z.string().max(40),
          message: z.string().max(4000),
          line: z.number().int().optional(),
          col: z.number().int().optional(),
        }),
      )
      .max(MAX_REPORT_ERRORS * 5),
  })

  app.post('/api/threads/:id/explorer-reports', async (c) => {
    const id = c.req.param('id')
    const calls = explorerCalls.get(id)
    if (!calls) {
      return c.json({ error: `No turn is running for thread: ${id}` }, 409)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = ExplorerReportSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    const sha = calls.get(parsed.data.toolCallId)
    if (!sha) {
      return c.json({ error: `Unknown explorer call: ${parsed.data.toolCallId}` }, 404)
    }
    const errors: ExplorerError[] = parsed.data.errors
    const report = boundReport({ status: parsed.data.status, errors })
    // The MCP process inserts the row when the tool runs, which can trail the tool_call event.
    const deadline = Date.now() + REPORT_ROW_WAIT_MS
    while (!recordReport(deps.db, id, sha, report)) {
      if (Date.now() >= deadline) {
        return c.json({ error: 'No explorer row for that call' }, 404)
      }
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    return c.json({ ok: true })
  })

  app.get('/api/explorers/:id', (c) => {
    const explorer = getExplorer(deps.db, c.req.param('id'))
    if (!explorer) {
      return c.json({ error: `Explorer not found: ${c.req.param('id')}` }, 404)
    }
    return c.json(explorer)
  })

  app.get('/api/notebooks/:notebookId/explorers', (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const explorers: ExplorerSummaryDto[] = listExplorers(deps.db, notebook.id)
    return c.json(explorers)
  })

  app.delete('/api/explorers/:id', (c) => {
    if (!deleteExplorer(deps.db, c.req.param('id'))) {
      return c.json({ error: `Explorer not found: ${c.req.param('id')}` }, 404)
    }
    return c.json({ ok: true })
  })

  app.put('/api/explorers/:id/state', async (c) => {
    const id = c.req.param('id')
    const text = await c.req.text()
    if (Buffer.byteLength(text, 'utf8') > MAX_EXPLORER_STATE + 64) {
      return c.json({ error: `State is larger than ${MAX_EXPLORER_STATE / 1024} KB` }, 413)
    }
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    if (typeof body !== 'object' || body === null || !('state' in body)) {
      return c.json({ error: 'Expected {state}' }, 400)
    }
    try {
      if (!saveExplorerState(deps.db, id, body.state)) {
        return c.json({ error: `Explorer not found: ${id}` }, 404)
      }
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 413)
    }
    return c.json({ ok: true })
  })

  app.post('/api/threads/:id/cancel', (c) => {
    const id = c.req.param('id')
    if (!getThread(deps.db, id)) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }
    return c.json({ cancelled: turns.cancel(id) })
  })

  async function resolveLiveVersions(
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
        if (getSource(deps.db, sourceId)) {
          loaded = await loadSource(deps.db, sourceId)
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

  // 9. Artifacts (quizzes and flashcards). They are created by the agent's save_* tools.
  app.get('/api/notebooks/:notebookId/artifacts', async (c) => {
    const notebook = routeNotebook(c)
    if (!notebook) return unknownNotebook(c)
    const artifacts = listArtifacts(deps.db, notebook.id)
    if (artifacts.length === 0) return c.json(artifacts)

    const rawProvRows = deps.db
      .prepare(
        `SELECT p.artifact_id, p.source_id, p.path, p.version FROM provenance p
         JOIN artifacts a ON a.id = p.artifact_id WHERE a.notebook_id = ?`,
      )
      .all(notebook.id)
    const provRows: { artifactId: string; sourceId: string; path: string; version: string }[] = []
    for (const row of rawProvRows) {
      if (
        typeof row === 'object' &&
        row !== null &&
        'artifact_id' in row &&
        'source_id' in row &&
        'path' in row &&
        'version' in row
      ) {
        provRows.push({
          artifactId: String(row.artifact_id),
          sourceId: String(row.source_id),
          path: String(row.path),
          version: String(row.version),
        })
      }
    }

    const liveVersions = await resolveLiveVersions(
      provRows.map((row) => ({ sourceId: row.sourceId, path: row.path })),
    )

    const staleByArtifact = new Map<string, number>()
    for (const row of provRows) {
      const live = liveVersions.get(`${row.sourceId}:${row.path}`) ?? null
      if (live === null || live !== row.version) {
        staleByArtifact.set(row.artifactId, (staleByArtifact.get(row.artifactId) ?? 0) + 1)
      }
    }

    const dueSummaries = getNotebookDeckDueSummaries(deps.db, notebook.id)

    const enriched: ArtifactSummaryDto[] = artifacts.map((artifact) => {
      const due = artifact.kind === 'flashcards' ? dueSummaries.get(artifact.id) : undefined
      return {
        ...artifact,
        staleFiles: staleByArtifact.get(artifact.id) ?? 0,
        ...(due ? { dueCount: due.dueCount, nextDueAt: due.nextDueAt } : {}),
      }
    })
    return c.json(enriched)
  })

  app.get('/api/artifacts/:id', async (c) => {
    const artifact = getArtifact(deps.db, c.req.param('id'))
    if (!artifact) {
      return c.json({ error: `Artifact not found: ${c.req.param('id')}` }, 404)
    }
    const liveVersions = await resolveLiveVersions(artifact.provenance)
    let staleFiles = 0
    const provenance: ProvenanceDto[] = artifact.provenance.map((p) => {
      const currentVersion = liveVersions.get(`${p.sourceId}:${p.path}`) ?? null
      const missing = currentVersion === null
      const stale = missing || currentVersion !== p.version
      if (stale) staleFiles += 1
      return {
        ...p,
        currentVersion,
        stale,
        missing,
      }
    })
    const due =
      artifact.kind === 'flashcards'
        ? getDeckDueSummary(deps.db, artifact.id, artifact.payload.cards.length)
        : undefined
    const enriched: ArtifactDto = {
      ...artifact,
      staleFiles,
      provenance,
      ...(due ? { dueCount: due.dueCount, nextDueAt: due.nextDueAt } : {}),
    }
    return c.json(enriched)
  })

  app.delete('/api/artifacts/:id', (c) => {
    if (!deleteArtifact(deps.db, c.req.param('id'))) {
      return c.json({ error: `Artifact not found: ${c.req.param('id')}` }, 404)
    }
    return c.json({ ok: true })
  })

  const SubmitAttemptSchema = z.object({
    answers: z.array(z.number().int().min(0).nullable()),
  })

  app.post('/api/artifacts/:id/attempts', async (c) => {
    const id = c.req.param('id')
    const artifact = getArtifact(deps.db, id)
    if (!artifact) {
      return c.json({ error: `Artifact not found: ${id}` }, 404)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400)
    }
    const parsed = SubmitAttemptSchema.safeParse(body)
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Invalid body' }, 400)
    }
    let attempt: AttemptDto
    try {
      attempt = addAttempt(deps.db, id, parsed.data.answers)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
    return c.json(attempt, 201)
  })

  // The notebook home (M20): cover, overview, pick-up rows.
  const overview = createOverviewService({
    db: deps.db,
    providers: deps.providers,
    detected: getDetectedProviders,
    log: (line) => console.error(line),
  })
  app.route(
    '/',
    notebookHomeRoutes({
      db: deps.db,
      notebooksDir: deps.notebooksDir,
      overview,
      notebookDto: (id) => {
        const notebook = getNotebook(deps.db, id)
        if (!notebook) throw new Error(`Notebook not found: ${id}`)
        return buildNotebookDto(notebook)
      },
    }),
  )

  app.route('/', studyLogRoutes({ db: deps.db }))
  app.route('/', sourceEditRoutes({ db: deps.db, buildSourceDto }))
  app.route('/', flashcardRoutes({ db: deps.db }))
  app.route(
    '/',
    podcastRoutes({
      db: deps.db,
      notebooksDir: deps.notebooksDir,
      runner: deps.podcast?.runner,
      capability: podcastCapability,
      ttsModel: deps.podcast?.ttsModel ?? DEFAULT_GEMINI_TTS_MODEL,
      resolveLiveVersions,
    }),
  )

  // Books from PDFs in the web app.
  if (deps.ingest) {
    app.route(
      '/',
      ingestRoutes({
        db: deps.db,
        dataDir: deps.ingest.dataDir,
        runner: deps.ingest.runner,
        uploadsDir: deps.uploadsDir ?? '',
        booksDir: deps.booksDir ?? '',
        extractor: deps.ingest.extractor,
      }),
    )
  } else {
    app.all('/api/ingest/*', (c) =>
      c.json({ error: 'PDF upload is not set up on this server' }, 503),
    )
  }

  // Unknown /api routes → 404 JSON
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))
  app.all('/api', (c) => c.json({ error: 'Not found' }, 404))

  // Static files and SPA fallback
  if (deps.webDist && existsSync(deps.webDist)) {
    const root = deps.webDist
    const indexPath = join(root, 'index.html')
    app.use('*', serveStatic({ root }))
    if (existsSync(indexPath)) {
      app.get('*', serveStatic({ path: indexPath }))
    }
  }

  // Final 404 handler for any unhandled routes
  app.notFound((c) => c.json({ error: 'Not found' }, 404))

  return app
}
