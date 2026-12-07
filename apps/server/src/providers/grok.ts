import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createJsonRpcClient, JsonRpcError } from '@corvus/provider-core/jsonrpc'
import {
  cachedModelList,
  createEventQueue,
  execCliVersion,
  formatPromptWithHistory,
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
  buildAcpMcpServers,
  createAcpUpdateNormalizer,
  createCorvusAcpServerRequestHandler,
  parseAcpModelState,
} from './acp.ts'

const PROBE_TIMEOUT_MS = 12_000
const INIT_TIMEOUT_MS = 30_000
const SESSION_TIMEOUT_MS = 30_000
const SESSION_NOT_FOUND_RE =
  /session[^.\n]*not found|no session|unknown session|invalid session|does not exist/i

/** Built-in Grok CLI tools disabled so the agent can only reach study sources via Corvus MCP. */
const GROK_DISALLOWED_BUILTIN_TOOLS = [
  'run_terminal_command',
  'read_file',
  'search_replace',
  'write',
  'list_dir',
  'grep',
  'kill_command_or_subagent',
  'get_command_or_subagent_output',
  'scheduler_create',
  'scheduler_delete',
  'scheduler_list',
  'monitor',
  'workflow',
  'enter_plan_mode',
  'exit_plan_mode',
  'web_search',
  'web_fetch',
  'image_gen',
  'image_edit',
  'image_to_video',
  'reference_to_video',
  'Bash',
  'Read',
  'Edit',
  'Write',
  'Glob',
  'Grep',
  'WebSearch',
  'WebFetch',
] as const

function buildGrokAgentProfile(system: string): string {
  const disallowed = GROK_DISALLOWED_BUILTIN_TOOLS.map((tool) => `  - ${tool}`).join('\n')
  const body =
    system.trim().length > 0
      ? system.trim()
      : 'You are Corvus, a read-only study assistant. Use only Corvus MCP tools.'
  return `---\nname: corvus-readonly\ndescription: Corvus read-only study assistant (MCP tools only)\ndisallowedTools:\n${disallowed}\n---\n${body}\n`
}

export type GrokProviderOptions = {
  mcp: McpLaunch
  bin?: string
  workDir: string
  spawnFn?: typeof spawn
}

/** Static fallback models used when Grok CLI is unavailable or probing fails. */
export const GROK_MODELS: readonly ModelOption[] = [
  {
    id: 'default',
    label: 'Default',
    note: 'Your Grok CLI setting',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.7',
    label: 'Grok 4.7',
    note: 'Latest frontier model',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.7-build-fast',
    label: 'Grok 4.7 Fast',
    note: 'Fast variant',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.6',
    label: 'Grok 4.6',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.5',
    label: 'Grok 4.5',
    efforts: ['low', 'medium', 'high'],
  },
]

function buildGrokSpawnArgs(opts: {
  model?: string
  effort?: string
  profilePath?: string
}): string[] {
  const args: string[] = [
    '--permission-mode',
    'default',
    '--tools',
    '',
    '--disable-web-search',
    '--no-memory',
    '--no-plan',
    '--no-subagents',
    'agent',
    '--no-leader',
  ]
  if (opts.profilePath) {
    args.push('--agent-profile', opts.profilePath)
  }
  if (opts.model && opts.model !== 'default') {
    args.push('--model', opts.model)
  }
  if (opts.effort && opts.effort !== 'default') {
    args.push('--reasoning-effort', opts.effort)
  }
  args.push('stdio')
  return args
}

export async function probeGrokModels(opts: {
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
    args: ['--no-memory', '--no-subagents', 'agent', '--no-leader', 'stdio'],
    cwd: opts.workDir,
    spawnFn: opts.spawnFn,
    onServerRequest: createCorvusAcpServerRequestHandler('corvus'),
  })
  try {
    const init = await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'corvus', version: '0.1.0' },
        _meta: { clientType: 'extension' },
      },
      opts.timeoutMs ?? PROBE_TIMEOUT_MS,
    )
    if (isRecord(init) && isRecord(init._meta)) {
      const parsed = parseAcpModelState(init._meta.modelState, 'Your Grok CLI setting')
      if (parsed) return parsed
    }
    return null
  } catch {
    return null
  } finally {
    await client.close()
  }
}

function extractSessionModel(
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

export function createGrokProvider(opts: GrokProviderOptions): ChatProvider {
  const bin = opts.bin ?? 'grok'
  const spawnImpl = opts.spawnFn ?? spawn
  const listModels = cachedModelList(
    () => probeGrokModels({ bin, workDir: opts.workDir, spawnFn: spawnImpl }),
    GROK_MODELS,
  )

  return {
    id: 'grok',
    label: 'Grok CLI',
    listModels,

    detect(): Promise<Detection> {
      return execCliVersion(bin, 'Grok CLI')
    },

    async complete(input: CompleteInput): Promise<CompleteResult> {
      if (input.signal?.aborted) {
        throw new Error('Cancelled')
      }
      await mkdir(opts.workDir, { recursive: true })
      const profilePath = join(opts.workDir, `.corvus-grok-profile-${randomUUID()}.md`)
      await writeFile(profilePath, buildGrokAgentProfile(input.system), 'utf8')
      try {
        return await acpComplete(
          {
            label: 'Grok CLI',
            bin,
            args: buildGrokSpawnArgs({ model: input.model, profilePath }),
            workDir: opts.workDir,
            spawnFn: spawnImpl,
            initMeta: { clientType: 'extension' },
            cancelMeta: { cancelTrigger: 'ctrl_c' },
          },
          input,
        )
      } finally {
        await rm(profilePath, { force: true }).catch(() => {})
      }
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

      const profilePath = join(opts.workDir, `.corvus-grok-profile-${randomUUID()}.md`)
      try {
        await writeFile(profilePath, buildGrokAgentProfile(input.system), 'utf8')
      } catch (err) {
        await rm(profilePath, { force: true }).catch(() => {})
        const message = err instanceof Error ? err.message : String(err)
        yield {
          type: 'done',
          status: 'failed',
          error: `Failed to write Grok agent profile in '${opts.workDir}': ${message}`,
          durationMs: Date.now() - startedAt,
        }
        return
      }

      const args = buildGrokSpawnArgs({
        model: input.model,
        effort: input.effort,
        profilePath,
      })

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
        await rm(profilePath, { force: true }).catch(() => {})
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
          client.notify('session/cancel', {
            sessionId: activeSessionId,
            _meta: { cancelTrigger: 'ctrl_c' },
          })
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

          const initResult = await client.request(
            'initialize',
            {
              protocolVersion: 1,
              clientCapabilities: {},
              clientInfo: { name: 'corvus', version: '0.1.0' },
              _meta: { clientType: 'extension' },
            },
            INIT_TIMEOUT_MS,
          )
          if (aborted) return

          const mcpServers = buildAcpMcpServers(opts.mcp, input.mcpEnv)
          let sessionResult: unknown
          const isResume = input.resume !== undefined

          if (isResume && input.resume) {
            const caps =
              isRecord(initResult) && isRecord(initResult.agentCapabilities)
                ? initResult.agentCapabilities
                : undefined
            const sessionCaps =
              caps && isRecord(caps.sessionCapabilities) ? caps.sessionCapabilities : undefined
            const method =
              sessionCaps && 'resume' in sessionCaps ? 'session/resume' : 'session/load'
            try {
              sessionResult = await client.request(
                method,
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
              throw new Error('Grok CLI ACP session/new returned no sessionId')
            }
            activeSessionId = newId
            queue.push({ type: 'session', sessionId: newId })
          }

          if (aborted) return

          let reportedModel = extractSessionModel(sessionResult, initResult, input.model)
          if (input.model && input.model !== 'default' && reportedModel !== input.model) {
            try {
              await client.request(
                'session/set_model',
                { sessionId: activeSessionId, modelId: input.model },
                SESSION_TIMEOUT_MS,
              )
              reportedModel = input.model
            } catch {
              // CLI --model flag already requested it; keep going if set_model isn't supported.
            }
          }

          if (reportedModel) {
            queue.push({ type: 'model', model: reportedModel })
          }

          if (aborted) return

          const promptText = isResume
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
        await rm(profilePath, { force: true }).catch(() => {})
      }
    },
  }
}
