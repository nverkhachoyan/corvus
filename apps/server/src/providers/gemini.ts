import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { createJsonRpcClient, JsonRpcError } from '@corvus/provider-core/jsonrpc'
import {
  cachedModelList,
  createEventQueue,
  execCliVersion,
  formatPromptWithSystemAndHistory,
  isRecord,
} from '@corvus/provider-core/process'
import type {
  ChatProvider,
  CompleteInput,
  CompleteResult,
  Detection,
  McpLaunch,
  ModelOption,
  TurnInput,
} from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import {
  acpComplete,
  applyAcpModelAndEffort,
  buildAcpMcpServers,
  createAcpUpdateNormalizer,
  createCorvusAcpServerRequestHandler,
  parseAcpConfigOptions,
  parseAcpModelState,
  parseAcpModelsFromConfigOptions,
} from './acp.ts'

const PROBE_TIMEOUT_MS = 12_000
const INIT_TIMEOUT_MS = 30_000
const SESSION_TIMEOUT_MS = 30_000
const SESSION_NOT_FOUND_RE =
  /session[^.\n]*not found|no session|unknown session|invalid session|does not exist/i

export type GeminiProviderOptions = {
  mcp: McpLaunch
  bin?: string
  workDir: string
  spawnFn?: typeof spawn
}

/** Static fallback models used when Antigravity CLI is unavailable or probing fails. */
export const GEMINI_MODELS: readonly ModelOption[] = [
  { id: 'default', label: 'Default', note: 'Your Antigravity setting' },
  { id: 'auto', label: 'Auto', note: 'Antigravity automatic model routing' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', note: 'Most capable reasoning model' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', note: 'Fast and balanced' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', note: 'Fastest' },
]

function buildAntigravitySpawnArgs(): string[] {
  return ['acp']
}

export async function probeGeminiModels(opts: {
  bin: string
  workDir: string
  spawnFn?: typeof spawn
  timeoutMs?: number
}): Promise<readonly ModelOption[] | null> {
  try {
    await mkdir(opts.workDir, { recursive: true })
  } catch {
    return null
  }
  const client = createJsonRpcClient({
    bin: opts.bin,
    args: buildAntigravitySpawnArgs(),
    cwd: opts.workDir,
    spawnFn: opts.spawnFn,
    onServerRequest: createCorvusAcpServerRequestHandler('corvus'),
  })
  try {
    const timeout = opts.timeoutMs ?? PROBE_TIMEOUT_MS
    const init = await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'corvus', version: '0.1.0' },
      },
      timeout,
    )
    if (isRecord(init) && isRecord(init._meta)) {
      const fromInit = parseAcpModelState(init._meta.modelState, 'Your Antigravity setting')
      if (fromInit) return fromInit
    }
    const session = await client.request(
      'session/new',
      { cwd: opts.workDir, mcpServers: [] },
      timeout,
    )
    if (isRecord(session)) {
      const fromSession = parseAcpModelState(session.models, 'Your Antigravity setting')
      if (fromSession) {
        const hasAnyEfforts = fromSession.some((m) => m.efforts && m.efforts.length > 0)
        if (!hasAnyEfforts) {
          const effortConfig = parseAcpConfigOptions(session).find(
            (c) => c.category === 'thought_level' || c.id === 'thought_level' || c.id === 'effort',
          )
          if (effortConfig && effortConfig.options.length > 0) {
            const efforts = effortConfig.options.map((o) => o.value)
            return fromSession.map((m) => ({ ...m, efforts: [...efforts] }))
          }
        }
        return fromSession
      }
      const fromConfig = parseAcpModelsFromConfigOptions(session, 'Your Antigravity setting')
      if (fromConfig) return fromConfig
    }
    return null
  } catch {
    return null
  } finally {
    await client.close()
  }
}

function extractGeminiSessionModel(
  sessionResult: unknown,
  requestedModel: string | undefined,
): string | undefined {
  if (isRecord(sessionResult) && isRecord(sessionResult.models)) {
    const id = sessionResult.models.currentModelId
    if (typeof id === 'string' && id.length > 0) return id
  }
  const modelConfig = parseAcpConfigOptions(sessionResult).find(
    (c) => c.category === 'model' || c.id === 'model',
  )
  if (modelConfig?.currentValue) return modelConfig.currentValue
  if (requestedModel && requestedModel !== 'default') return requestedModel
  return undefined
}

export function createGeminiProvider(opts: GeminiProviderOptions): ChatProvider {
  const bin = opts.bin ?? 'agy'
  const spawnImpl = opts.spawnFn ?? spawn
  const listModels = cachedModelList(
    () => probeGeminiModels({ bin, workDir: opts.workDir, spawnFn: spawnImpl }),
    GEMINI_MODELS,
  )

  return {
    id: 'gemini',
    label: 'Antigravity',
    listModels,

    detect(): Promise<Detection> {
      return execCliVersion(bin, 'Antigravity')
    },

    complete(input: CompleteInput): Promise<CompleteResult> {
      return acpComplete(
        {
          label: 'Antigravity',
          bin,
          args: buildAntigravitySpawnArgs(),
          workDir: opts.workDir,
          spawnFn: spawnImpl,
          inlineSystem: true,
        },
        input,
      )
    },

    async *turn(input: TurnInput): AsyncIterable<ChatEvent> {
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

      const args = buildAntigravitySpawnArgs()
      const queue = createEventQueue<ChatEvent>()
      const normalizer = createAcpUpdateNormalizer()
      let promptActive = false

      let client: ReturnType<typeof createJsonRpcClient>
      try {
        client = createJsonRpcClient({
          bin,
          args,
          cwd: opts.workDir,
          spawnFn: spawnImpl,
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
        const message = err instanceof Error ? err.message : String(err)
        yield {
          type: 'done',
          status: 'failed',
          error: `Failed to start '${bin}': ${message}`,
          durationMs: Date.now() - startedAt,
        }
        return
      }

      let activeSessionId: string | undefined
      let aborted = false

      const onAbort = () => {
        aborted = true
        if (activeSessionId) {
          client.notify('session/cancel', { sessionId: activeSessionId })
        }
        void client.close()
      }
      input.signal?.addEventListener('abort', onAbort, { once: true })
      if (input.signal?.aborted) {
        onAbort()
      }

      const runPromise = (async (): Promise<void> => {
        try {
          if (aborted) return

          await client.request(
            'initialize',
            {
              protocolVersion: 1,
              clientCapabilities: {},
              clientInfo: { name: 'corvus', version: '0.1.0' },
            },
            INIT_TIMEOUT_MS,
          )
          if (aborted) return

          const mcpServers = buildAcpMcpServers(opts.mcp, input.mcpEnv)
          let sessionResult: unknown
          const isResume = input.resume !== undefined

          if (isResume && input.resume) {
            try {
              sessionResult = await client.request(
                'session/load',
                {
                  sessionId: input.resume,
                  cwd: opts.workDir,
                  mcpServers,
                },
                SESSION_TIMEOUT_MS,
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
              SESSION_TIMEOUT_MS,
            )
            const newId =
              isRecord(sessionResult) && typeof sessionResult.sessionId === 'string'
                ? sessionResult.sessionId
                : undefined
            if (!newId) {
              throw new Error('Antigravity ACP session/new returned no sessionId')
            }
            activeSessionId = newId
            queue.push({ type: 'session', sessionId: newId })
          }

          if (aborted) return

          const reportedModel = await applyAcpModelAndEffort({
            client,
            sessionId: activeSessionId,
            sessionResult,
            model: input.model,
            effort: input.effort,
            currentModel: extractGeminiSessionModel(sessionResult, input.model),
            timeoutMs: SESSION_TIMEOUT_MS,
          })

          if (reportedModel) {
            queue.push({ type: 'model', model: reportedModel })
          }

          if (aborted) return

          const promptText = isResume
            ? input.prompt
            : formatPromptWithSystemAndHistory(input.system, input.prompt, input.history, true)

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
      }
    },
  }
}
