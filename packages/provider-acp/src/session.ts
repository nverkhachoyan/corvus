import type { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import {
  createJsonRpcClient,
  type JsonRpcClient,
  JsonRpcError,
} from '@corvus/provider-core/jsonrpc'
import {
  createEventQueue,
  formatPromptWithHistory,
  formatPromptWithSystemAndHistory,
  isRecord,
} from '@corvus/provider-core/process'
import type {
  CompleteInput,
  CompleteResult,
  McpLaunch,
  TurnInput,
} from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import { applyAcpModelAndEffort } from './models.ts'
import { createAcpUpdateNormalizer } from './normalizer.ts'
import { buildAcpMcpServers, createCorvusAcpServerRequestHandler } from './permissions.ts'

const ACP_INIT_TIMEOUT_MS = 30_000
const ACP_SESSION_TIMEOUT_MS = 30_000
const ACP_COMPLETE_TIMEOUT_MS = 15 * 60_000
const SESSION_NOT_FOUND_RE =
  /session[^.\n]*not found|no session|unknown session|invalid session|does not exist/i

export type AcpCompleteOptions = {
  label: string
  bin: string
  args: readonly string[]
  workDir: string
  env?: NodeJS.ProcessEnv
  spawnFn?: typeof spawn
  initMeta?: Record<string, unknown>
  cancelMeta?: Record<string, unknown>
  /** Prepend `input.system` to the prompt text when the CLI has no system-prompt flag/profile. */
  inlineSystem?: boolean
  initTimeoutMs?: number
  sessionTimeoutMs?: number
}

export type AcpTurnPrepared = {
  args?: readonly string[]
  cleanup?: () => Promise<void>
}

export type AcpTurnModelContext = {
  client: JsonRpcClient
  sessionId: string
  initResult: unknown
  sessionResult: unknown
  model?: string
  effort?: string
  timeoutMs: number
}

export type AcpTurnOptions = {
  label: string
  bin: string
  args?: readonly string[]
  workDir: string
  mcp: McpLaunch
  env?: NodeJS.ProcessEnv
  spawnFn?: typeof spawn
  initMeta?: Record<string, unknown>
  cancelMeta?: Record<string, unknown>
  /** `'load'` always calls `session/load`; `'auto'` prefers `session/resume` when advertised in `initialize`. */
  resumeMethod?: 'load' | 'auto'
  initTimeoutMs?: number
  sessionTimeoutMs?: number
  prepare?: () => Promise<AcpTurnPrepared>
  applyModel?: (ctx: AcpTurnModelContext) => Promise<string | undefined>
  formatPrompt?: (input: TurnInput, isResume: boolean) => string
}

export function extractAcpSessionModel(
  sessionResult: unknown,
  initResult: unknown,
  requestedModel: string | undefined,
): string | undefined {
  if (isRecord(sessionResult) && isRecord(sessionResult.models)) {
    const id = sessionResult.models.currentModelId
    if (typeof id === 'string' && id.length > 0) return id
  }
  if (isRecord(initResult) && isRecord(initResult._meta) && isRecord(initResult._meta.modelState)) {
    const id = initResult._meta.modelState.currentModelId
    if (typeof id === 'string' && id.length > 0) return id
  }
  if (requestedModel && requestedModel !== 'default') return requestedModel
  return undefined
}

function extractAcpCostUsd(promptResult: unknown): number | null {
  if (!isRecord(promptResult)) return null
  if (typeof promptResult.costUsd === 'number') return promptResult.costUsd
  if (typeof promptResult.total_cost_usd === 'number') return promptResult.total_cost_usd
  if (isRecord(promptResult._meta) && typeof promptResult._meta.costUsd === 'number') {
    return promptResult._meta.costUsd
  }
  if (isRecord(promptResult.usage) && typeof promptResult.usage.costUsd === 'number') {
    return promptResult.usage.costUsd
  }
  return null
}

function supportsSessionResume(initResult: unknown): boolean {
  const caps =
    isRecord(initResult) && isRecord(initResult.agentCapabilities)
      ? initResult.agentCapabilities
      : undefined
  const sessionCaps =
    caps && isRecord(caps.sessionCapabilities) ? caps.sessionCapabilities : undefined
  return sessionCaps !== undefined && 'resume' in sessionCaps
}

export async function* acpTurn(opts: AcpTurnOptions, input: TurnInput): AsyncIterable<ChatEvent> {
  const startedAt = Date.now()
  if (input.signal?.aborted) {
    yield { type: 'done', status: 'interrupted', durationMs: 0 }
    return
  }

  try {
    await mkdir(opts.workDir, { recursive: true })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    yield {
      type: 'done',
      status: 'failed',
      error: `Failed to create workDir '${opts.workDir}': ${message}`,
      durationMs: Date.now() - startedAt,
    }
    return
  }

  if (input.signal?.aborted) {
    yield { type: 'done', status: 'interrupted', durationMs: Date.now() - startedAt }
    return
  }

  let args = opts.args ?? []
  let cleanup: (() => Promise<void>) | undefined
  if (opts.prepare) {
    try {
      const prepared = await opts.prepare()
      if (prepared.args) args = prepared.args
      cleanup = prepared.cleanup
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      yield {
        type: 'done',
        status: 'failed',
        error: message,
        durationMs: Date.now() - startedAt,
      }
      return
    }
  }

  const queue = createEventQueue<ChatEvent>()
  const normalizer = createAcpUpdateNormalizer()
  let promptActive = false

  let client: JsonRpcClient
  try {
    client = createJsonRpcClient({
      bin: opts.bin,
      args,
      cwd: opts.workDir,
      env: opts.env,
      spawnFn: opts.spawnFn,
      onServerRequest: createCorvusAcpServerRequestHandler('corvus'),
      onNotification: (method, params) => {
        if (!promptActive) return
        const events = normalizer.handleNotification(method, params)
        for (const event of events) {
          queue.push(event)
        }
      },
    })
  } catch (err) {
    await cleanup?.()
    const message = err instanceof Error ? err.message : String(err)
    yield {
      type: 'done',
      status: 'failed',
      error: `Failed to start '${opts.bin}': ${message}`,
      durationMs: Date.now() - startedAt,
    }
    return
  }

  let activeSessionId: string | undefined
  let aborted = false

  const onAbort = () => {
    aborted = true
    if (activeSessionId) {
      client.notify('session/cancel', {
        sessionId: activeSessionId,
        ...(opts.cancelMeta ? { _meta: opts.cancelMeta } : {}),
      })
    }
    void client.close()
  }
  input.signal?.addEventListener('abort', onAbort, { once: true })
  if (input.signal?.aborted) {
    onAbort()
  }

  const initTimeout = opts.initTimeoutMs ?? ACP_INIT_TIMEOUT_MS
  const sessionTimeout = opts.sessionTimeoutMs ?? ACP_SESSION_TIMEOUT_MS

  const runPromise = (async (): Promise<void> => {
    try {
      if (aborted) return

      const initResult = await client.request(
        'initialize',
        {
          protocolVersion: 1,
          clientCapabilities: {},
          clientInfo: { name: 'corvus', version: '0.1.0' },
          ...(opts.initMeta ? { _meta: opts.initMeta } : {}),
        },
        initTimeout,
      )
      if (aborted) return

      const mcpServers = buildAcpMcpServers(opts.mcp, input.mcpEnv)
      let sessionResult: unknown
      const isResume = input.resume !== undefined

      if (isResume && input.resume) {
        const method =
          opts.resumeMethod === 'auto' && supportsSessionResume(initResult)
            ? 'session/resume'
            : 'session/load'
        try {
          sessionResult = await client.request(
            method,
            {
              sessionId: input.resume,
              cwd: opts.workDir,
              mcpServers,
            },
            sessionTimeout,
          )
          activeSessionId = input.resume
        } catch (err) {
          const raw = err instanceof Error ? err.message : String(err)
          if (
            SESSION_NOT_FOUND_RE.test(raw) ||
            (err instanceof JsonRpcError && err.code === -32602)
          ) {
            throw new Error(`Session '${input.resume}' not found: ${raw}`)
          }
          throw err
        }
      } else {
        sessionResult = await client.request(
          'session/new',
          {
            cwd: opts.workDir,
            mcpServers,
          },
          sessionTimeout,
        )
        const newId =
          isRecord(sessionResult) && typeof sessionResult.sessionId === 'string'
            ? sessionResult.sessionId
            : undefined
        if (!newId) {
          throw new Error(`${opts.label} ACP session/new returned no sessionId`)
        }
        activeSessionId = newId
        queue.push({ type: 'session', sessionId: newId })
      }

      if (aborted) return

      const reportedModel = opts.applyModel
        ? await opts.applyModel({
            client,
            sessionId: activeSessionId,
            initResult,
            sessionResult,
            model: input.model,
            effort: input.effort,
            timeoutMs: sessionTimeout,
          })
        : await applyAcpModelAndEffort({
            client,
            sessionId: activeSessionId,
            sessionResult,
            model: input.model,
            effort: input.effort,
            currentModel: extractAcpSessionModel(sessionResult, initResult, input.model),
            timeoutMs: sessionTimeout,
          })

      if (reportedModel) {
        queue.push({ type: 'model', model: reportedModel })
      }

      if (aborted) return

      const promptText = opts.formatPrompt
        ? opts.formatPrompt(input, isResume)
        : isResume
          ? input.prompt
          : formatPromptWithHistory(input.prompt, input.history)

      promptActive = true
      const promptResult = await client.request('session/prompt', {
        sessionId: activeSessionId,
        prompt: [{ type: 'text', text: promptText }],
      })
      promptActive = false

      const elapsedMs = Date.now() - startedAt
      if (aborted || input.signal?.aborted) {
        queue.push({ type: 'done', status: 'interrupted', durationMs: elapsedMs })
        return
      }

      const stopReason =
        isRecord(promptResult) && typeof promptResult.stopReason === 'string'
          ? promptResult.stopReason
          : 'end_turn'

      if (stopReason === 'cancelled') {
        queue.push({ type: 'done', status: 'interrupted', durationMs: elapsedMs })
        return
      }

      queue.push({ type: 'done', status: 'completed', durationMs: elapsedMs })
    } catch (err) {
      promptActive = false
      const elapsedMs = Date.now() - startedAt
      if (aborted || input.signal?.aborted) {
        queue.push({ type: 'done', status: 'interrupted', durationMs: elapsedMs })
        return
      }
      const message = err instanceof Error ? err.message : String(err)
      const stderrTail = client.stderrTail()
      const error = stderrTail ? `${message}\nstderr:\n${stderrTail}` : message
      queue.push({ type: 'done', status: 'failed', error, durationMs: elapsedMs })
    } finally {
      queue.finish()
    }
  })()

  try {
    for await (const event of queue) {
      yield event
    }
    await runPromise
  } finally {
    input.signal?.removeEventListener('abort', onAbort)
    await client.close()
    await cleanup?.()
  }
}

export async function acpComplete(
  opts: AcpCompleteOptions,
  input: CompleteInput,
): Promise<CompleteResult> {
  if (input.signal?.aborted) {
    throw new Error('Cancelled')
  }

  await mkdir(opts.workDir, { recursive: true })
  if (input.signal?.aborted) {
    throw new Error('Cancelled')
  }

  const normalizer = createAcpUpdateNormalizer()
  const chunks: string[] = []
  let promptActive = false

  let client: JsonRpcClient
  try {
    client = createJsonRpcClient({
      bin: opts.bin,
      args: opts.args,
      cwd: opts.workDir,
      env: opts.env,
      spawnFn: opts.spawnFn,
      onServerRequest: createCorvusAcpServerRequestHandler(null),
      onNotification: (method, params) => {
        if (!promptActive) return
        const events = normalizer.handleNotification(method, params)
        for (const event of events) {
          if (event.type === 'text') {
            chunks.push(event.text)
          }
        }
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to start '${opts.bin}': ${message}`)
  }

  let activeSessionId: string | undefined
  let aborted = false

  const onAbort = () => {
    aborted = true
    if (activeSessionId) {
      client.notify('session/cancel', {
        sessionId: activeSessionId,
        ...(opts.cancelMeta ? { _meta: opts.cancelMeta } : {}),
      })
    }
    void client.close()
  }
  input.signal?.addEventListener('abort', onAbort, { once: true })
  if (input.signal?.aborted) {
    onAbort()
  }

  const initTimeout = opts.initTimeoutMs ?? ACP_INIT_TIMEOUT_MS
  const sessionTimeout = opts.sessionTimeoutMs ?? ACP_SESSION_TIMEOUT_MS
  const promptTimeout = input.timeoutMs ?? ACP_COMPLETE_TIMEOUT_MS

  try {
    if (aborted) throw new Error('Cancelled')

    const initResult = await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'corvus', version: '0.1.0' },
        ...(opts.initMeta ? { _meta: opts.initMeta } : {}),
      },
      initTimeout,
    )
    if (aborted) throw new Error('Cancelled')

    const sessionResult = await client.request(
      'session/new',
      {
        cwd: opts.workDir,
        mcpServers: [],
      },
      sessionTimeout,
    )
    const sessionId =
      isRecord(sessionResult) && typeof sessionResult.sessionId === 'string'
        ? sessionResult.sessionId
        : undefined
    if (!sessionId) {
      throw new Error(`${opts.label} ACP session/new returned no sessionId`)
    }
    activeSessionId = sessionId
    if (aborted) throw new Error('Cancelled')

    const reportedModel =
      (await applyAcpModelAndEffort({
        client,
        sessionId,
        sessionResult,
        model: input.model,
        currentModel: extractAcpSessionModel(sessionResult, initResult, input.model),
        timeoutMs: sessionTimeout,
      })) ?? null
    if (aborted) throw new Error('Cancelled')

    const promptText = opts.inlineSystem
      ? formatPromptWithSystemAndHistory(input.system, input.text, [], false)
      : input.text

    const promptBlocks: Record<string, unknown>[] = [
      ...(input.images ?? []).map((img) => ({
        type: 'image',
        mimeType: img.mediaType,
        data: Buffer.from(img.data).toString('base64'),
      })),
      { type: 'text', text: promptText },
    ]

    promptActive = true
    const promptResult = await client.request(
      'session/prompt',
      {
        sessionId,
        prompt: promptBlocks,
      },
      promptTimeout,
    )
    promptActive = false

    if (aborted || input.signal?.aborted) {
      throw new Error('Cancelled')
    }

    const stopReason =
      isRecord(promptResult) && typeof promptResult.stopReason === 'string'
        ? promptResult.stopReason
        : 'end_turn'
    if (stopReason === 'cancelled') {
      throw new Error('Cancelled')
    }

    return {
      text: chunks.join(''),
      model: reportedModel,
      costUsd: extractAcpCostUsd(promptResult),
    }
  } catch (err) {
    promptActive = false
    if (aborted || input.signal?.aborted) {
      throw new Error('Cancelled')
    }
    const raw = err instanceof Error ? err.message : String(err)
    const stderrTail = client.stderrTail()
    const detail = stderrTail && !raw.includes(stderrTail) ? `${raw}\nstderr:\n${stderrTail}` : raw
    throw new Error(detail.startsWith(opts.label) ? detail : `${opts.label} failed: ${detail}`)
  } finally {
    input.signal?.removeEventListener('abort', onAbort)
    await client.close()
  }
}
