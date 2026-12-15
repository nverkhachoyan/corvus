import type { DatabaseSync } from 'node:sqlite'
import { pickProvider } from '@corvus/provider-core/registry'
import type { ChatProvider } from '@corvus/provider-core/types'
import { QUIZ_CONFIDENCE } from '@corvus/shared/artifacts'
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
import type { ExplorerError } from '@corvus/shared/explorers'
import type { ProviderDto } from '@corvus/shared/providers'
import { type Context, Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import type { Message, Thread } from '../chat/threads.ts'
import {
  createThread,
  deleteThread,
  getMessages,
  getThread,
  updateThread,
} from '../chat/threads.ts'
import { runChatTurn } from '../chat/turn.ts'
import { boundReport, htmlSha256, MAX_REPORT_ERRORS, recordReport } from '../explorers.ts'
import { resolveNotebookDefault } from '../settings.ts'
import { routeNotebook, unknownNotebook } from './helpers.ts'
import type { TurnRegistry } from './turns.ts'

// How long a render report waits for the MCP process to insert its explorer row.
const REPORT_ROW_WAIT_MS = 3_000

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

function renderExplorerHtml(event: ChatEvent): string | null {
  if (event.type !== 'tool_call' || event.name !== 'render_explorer') return null
  const input = event.input
  if (typeof input === 'object' && input !== null && 'html' in input) {
    return typeof input.html === 'string' ? input.html : null
  }
  return null
}

const CreateThreadSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  effort: z.string().optional(),
  fastMode: z.boolean().optional(),
})

const UpdateThreadSchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty').max(200, 'Title is too long'),
})

const TurnRequestSchema = z.object({
  text: z.string().min(1, 'Text cannot be empty'),
  provider: z.string().optional(),
  model: z.string().optional(),
  effort: z.string().optional(),
  fastMode: z.boolean().optional(),
  retry: z.boolean().optional(),
  timeZone: z.string().max(100).optional(),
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
      typed: z.string().max(20_000).optional(),
      choicesHidden: z.boolean().optional(),
      confidence: z.enum(QUIZ_CONFIDENCE).optional(),
    })
    .optional(),
})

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

export function threadRoutes(deps: {
  db: DatabaseSync
  providers: readonly ChatProvider[]
  turns: TurnRegistry
  getDetectedProviders: () => Promise<ProviderDto[]>
}): Hono {
  const app = new Hono()
  // threadId -> (render_explorer tool_call id -> sha256 of its html), for active turns.
  const explorerCalls = new Map<string, Map<string, string>>()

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
      const subscription = deps.turns.subscribe(threadId, write)
      if (!subscription) return
      for (const event of subscription.backlog) write(event)
      const left = new Promise<void>((resolve) => stream.onAbort(resolve))
      await Promise.race([subscription.finished, left])
      subscription.unsubscribe()
      await writing
    })
  }

  app.get('/api/notebooks/:notebookId/threads', (c) => {
    const notebook = routeNotebook(deps.db, c)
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
        COALESCE(
          (SELECT MAX(m.created_at) FROM messages m WHERE m.thread_id = t.id),
          t.created_at
        ) AS updated_at
      FROM threads t
      WHERE t.notebook_id = ?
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
        running: deps.turns.isActive(String(r.id)),
      }
    })
    return c.json(threads)
  })

  app.post('/api/notebooks/:notebookId/threads', async (c) => {
    const notebook = routeNotebook(deps.db, c)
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
      const resolved = resolveNotebookDefault(
        deps.db,
        notebook.id,
        await deps.getDetectedProviders(),
      )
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
    const threadDto = toThreadDto(thread, updatedAt, deps.turns.isActive(thread.id))
    const detail: ThreadDetailDto = {
      thread: threadDto,
      messages: messageDtos,
    }
    return c.json(detail)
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
        deps.turns.isActive(updated.id),
      ),
    )
  })

  app.delete('/api/threads/:id', async (c) => {
    const id = c.req.param('id')
    const thread = getThread(deps.db, id)
    if (!thread) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }
    await deps.turns.stop(id)
    deleteThread(deps.db, id)
    return c.json({ ok: true })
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

    if (deps.turns.isActive(id)) {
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

    const started = deps.turns.start(id, async (emit, signal) => {
      const calls = new Map<string, string>()
      explorerCalls.set(id, calls)
      try {
        await runChatTurn(deps.db, provider, id, turnReq.text, {
          model: switchingProvider ? (turnReq.model ?? 'default') : turnReq.model,
          effort: switchingProvider ? (turnReq.effort ?? 'default') : turnReq.effort,
          fastMode: targetFastMode,
          viewer: 'web',
          timeZone: turnReq.timeZone,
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

  app.get('/api/threads/:id/turn', (c) => {
    const id = c.req.param('id')
    if (!getThread(deps.db, id)) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }
    if (!deps.turns.isActive(id)) {
      return c.json({ error: `No turn is running for thread: ${id}` }, 404)
    }
    return streamTurnEvents(c, id)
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

  app.post('/api/threads/:id/cancel', (c) => {
    const id = c.req.param('id')
    if (!getThread(deps.db, id)) {
      return c.json({ error: `Thread not found: ${id}` }, 404)
    }
    return c.json({ cancelled: deps.turns.cancel(id) })
  })

  return app
}
