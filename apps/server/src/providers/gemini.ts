import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import {
  AcpRpcError,
  acpComplete,
  buildAcpMcpServers,
  createAcpClient,
  createAcpUpdateNormalizer,
  createCorvusAcpServerRequestHandler,
  parseAcpModelState,
} from './acp.ts'
import {
  cachedModelList,
  createEventQueue,
  execCliVersion,
  formatPromptWithSystemAndHistory,
  isRecord,
} from './process.ts'
import type {
  ChatEvent,
  ChatProvider,
  CompleteInput,
  CompleteResult,
  Detection,
  McpLaunch,
  ModelOption,
  TurnInput,
} from './types.ts'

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

/** Static fallback models used when Gemini CLI is unavailable or probing fails. */
export const GEMINI_MODELS: readonly ModelOption[] = [
  { id: 'default', label: 'Default', note: 'Your Gemini CLI setting' },
  { id: 'auto', label: 'Auto', note: 'Gemini CLI automatic model routing' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', note: 'Most capable reasoning model' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', note: 'Fast and balanced' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', note: 'Fastest' },
]

function buildGeminiSpawnArgs(model?: string): string[] {
  const args: string[] = [
    '--acp',
    '--approval-mode',
    'default',
    '--allowed-mcp-server-names',
    'corvus',
  ]
  if (model && model !== 'default') {
    args.push('--model', model)
  }
  return args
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
  const client = createAcpClient({
    bin: opts.bin,
    args: ['--acp', '--approval-mode', 'default', '--allowed-mcp-server-names', 'corvus'],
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
      const fromInit = parseAcpModelState(init._meta.modelState, 'Your Gemini CLI setting')
      if (fromInit) return fromInit
    }
    const session = await client.request(
      'session/new',
      { cwd: opts.workDir, mcpServers: [] },
      timeout,
    )
    if (isRecord(session)) {
      const fromSession = parseAcpModelState(session.models, 'Your Gemini CLI setting')
      if (fromSession) return fromSession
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
  if (requestedModel && requestedModel !== 'default') return requestedModel
  return undefined
}

export function createGeminiProvider(opts: GeminiProviderOptions): ChatProvider {
  const bin = opts.bin ?? 'gemini'
  const spawnImpl = opts.spawnFn ?? spawn
  const listModels = cachedModelList(
    () => probeGeminiModels({ bin, workDir: opts.workDir, spawnFn: spawnImpl }),
    GEMINI_MODELS,
  )

  return {
    id: 'gemini',
    label: 'Gemini CLI',
    listModels,

    detect(): Promise<Detection> {
      return execCliVersion(bin, 'Gemini CLI')
    },

    complete(input: CompleteInput): Promise<CompleteResult> {
      return acpComplete(
        {
          label: 'Gemini CLI',
          bin,
          args: buildGeminiSpawnArgs(input.model),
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

      const args = buildGeminiSpawnArgs(input.model)
      const queue = createEventQueue<ChatEvent>()
      const normalizer = createAcpUpdateNormalizer()
      let promptActive = false

      let client: ReturnType<typeof createAcpClient>
      try {
        client = createAcpClient({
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
                (err instanceof AcpRpcError && err.code === -32602)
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
              throw new Error('Gemini CLI ACP session/new returned no sessionId')
            }
            activeSessionId = newId
            queue.push({ type: 'session', sessionId: newId })
          }

          if (aborted) return

          let reportedModel = extractGeminiSessionModel(sessionResult, input.model)
          if (input.model && input.model !== 'default' && reportedModel !== input.model) {
            try {
              await client.request(
                'session/set_model',
                { sessionId: activeSessionId, modelId: input.model },
                SESSION_TIMEOUT_MS,
              )
              reportedModel = input.model
            } catch {
              // CLI --model flag already set the model.
            }
          }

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
