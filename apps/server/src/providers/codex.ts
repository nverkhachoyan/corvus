import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { createJsonRpcClient, JsonRpcError } from '@corvus/provider-core/jsonrpc'
import {
  cachedModelList,
  createEventQueue,
  execCliVersion,
  extractTextOutput,
  formatPromptWithHistory,
  isRecord,
  stripCorvusPrefix,
} from '@corvus/provider-core/process'
import type {
  ChatProvider,
  Detection,
  McpLaunch,
  ModelOption,
  TurnInput,
} from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'

const PROBE_TIMEOUT_MS = 10_000
const INIT_TIMEOUT_MS = 20_000
const THREAD_TIMEOUT_MS = 20_000
const SESSION_NOT_FOUND_RE =
  /thread[^.\n]*not found|session[^.\n]*not found|no thread|unknown thread|does not exist/i

export type CodexProviderOptions = {
  mcp: McpLaunch
  bin?: string
  workDir: string
  spawnFn?: typeof spawn
}

/** Static fallback models used when Codex CLI is unavailable or probing fails. */
export const CODEX_MODELS: readonly ModelOption[] = [
  {
    id: 'default',
    label: 'Default',
    note: 'Your Codex setting',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'gpt-5.4',
    label: 'GPT-5.4',
    note: 'Latest frontier model',
    efforts: ['low', 'medium', 'high', 'xhigh'],
    fastMode: true,
  },
  {
    id: 'gpt-5.3-codex',
    label: 'GPT-5.3 Codex',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'gpt-5.2-codex',
    label: 'GPT-5.2 Codex',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'gpt-5.1-codex-mini',
    label: 'GPT-5.1 Codex Mini',
    note: 'Fastest',
    efforts: ['low', 'medium', 'high'],
  },
]

function formatTomlInlineTable(env: Record<string, string>): string {
  const entries = Object.entries(env).map(
    ([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(value)}`,
  )
  return `{ ${entries.join(', ')} }`
}

function buildCodexSpawnArgs(mcp?: McpLaunch, mcpEnv?: Record<string, string>): string[] {
  const args: string[] = [
    'app-server',
    '--disable',
    'apps',
    '--disable',
    'connectors',
    '--disable',
    'plugins',
    '-c',
    'approval_policy="on-request"',
    '-c',
    'sandbox_mode="read-only"',
  ]
  if (mcp) {
    const mergedEnv = { ...mcp.env, ...mcpEnv }
    args.push(
      '-c',
      `mcp_servers.corvus.command=${JSON.stringify(mcp.command)}`,
      '-c',
      `mcp_servers.corvus.args=${JSON.stringify(mcp.args)}`,
      '-c',
      `mcp_servers.corvus.env=${formatTomlInlineTable(mergedEnv)}`,
    )
  }
  return args
}

export function parseCodexModelList(data: readonly unknown[]): ModelOption[] | null {
  const discovered: ModelOption[] = []
  let defaultEntry: ModelOption | undefined

  for (const item of data) {
    if (!isRecord(item)) continue
    const id =
      typeof item.model === 'string' && item.model.length > 0
        ? item.model
        : typeof item.id === 'string' && item.id.length > 0
          ? item.id
          : undefined
    if (!id) continue
    const label =
      typeof item.displayName === 'string' && item.displayName.trim().length > 0
        ? item.displayName.trim()
        : id
    const option: ModelOption = { id, label }
    if (typeof item.description === 'string' && item.description.trim().length > 0) {
      option.note = item.description.trim()
    }
    if (Array.isArray(item.supportedReasoningEfforts)) {
      const efforts: string[] = []
      for (const eff of item.supportedReasoningEfforts) {
        if (
          isRecord(eff) &&
          typeof eff.reasoningEffort === 'string' &&
          eff.reasoningEffort.length > 0
        ) {
          efforts.push(eff.reasoningEffort)
        } else if (typeof eff === 'string' && eff.length > 0) {
          efforts.push(eff)
        }
      }
      if (efforts.length > 0) {
        option.efforts = efforts
      }
    }
    const hasFastTier =
      (Array.isArray(item.serviceTiers) &&
        item.serviceTiers.some((tier) => isRecord(tier) && tier.id === 'fast')) ||
      (Array.isArray(item.additionalSpeedTiers) && item.additionalSpeedTiers.includes('fast'))
    if (hasFastTier) {
      option.fastMode = true
    }
    if (item.isDefault === true) {
      defaultEntry = option
    }
    discovered.push(option)
  }

  if (discovered.length === 0) return null

  const defaultOption: ModelOption = {
    id: 'default',
    label: defaultEntry ? `Default · ${defaultEntry.label}` : 'Default',
    note: 'Your Codex setting',
    ...(defaultEntry ? { resolved: defaultEntry.id } : {}),
    ...(defaultEntry?.efforts ? { efforts: [...defaultEntry.efforts] } : {}),
    ...(defaultEntry?.fastMode ? { fastMode: true } : {}),
  }

  return [defaultOption, ...discovered.filter((m) => m.id !== 'default')]
}

export async function probeCodexModels(opts: {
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
    args: buildCodexSpawnArgs(),
    cwd: opts.workDir,
    spawnFn: opts.spawnFn,
  })
  try {
    const timeout = opts.timeoutMs ?? PROBE_TIMEOUT_MS
    await client.request(
      'initialize',
      {
        clientInfo: { name: 'corvus', version: '0.1.0' },
        capabilities: {},
      },
      timeout,
    )
    client.notify('initialized', {})

    const allItems: unknown[] = []
    let cursor: string | null | undefined
    let pages = 0
    do {
      const response = await client.request('model/list', cursor ? { cursor } : {}, timeout)
      if (!isRecord(response) || !Array.isArray(response.data)) break
      allItems.push(...response.data)
      cursor = typeof response.nextCursor === 'string' ? response.nextCursor : null
      pages += 1
    } while (cursor && pages < 5)

    return parseCodexModelList(allItems)
  } catch {
    return null
  } finally {
    await client.close()
  }
}

function handleCodexServerRequest(method: string, params: unknown): unknown {
  // Always decline shell command execution and file modification approvals to enforce read-only sources.
  if (
    method === 'item/commandExecution/requestApproval' ||
    method === 'item/fileChange/requestApproval' ||
    method === 'execCommandApproval' ||
    method === 'applyPatchApproval'
  ) {
    return { decision: 'decline' }
  }
  if (method.includes('mcp') && method.includes('Approval')) {
    const server =
      isRecord(params) && typeof params.server === 'string'
        ? params.server
        : isRecord(params) && typeof params.mcpServer === 'string'
          ? params.mcpServer
          : ''
    return { decision: server === 'corvus' ? 'accept' : 'decline' }
  }
  throw new JsonRpcError(-32601, `Unsupported server request: ${method}`)
}

function extractCodexMcpResult(item: Record<string, unknown>): {
  output: string
  isError: boolean
} {
  if (item.error !== null && item.error !== undefined) {
    const errMsg =
      isRecord(item.error) && typeof item.error.message === 'string'
        ? item.error.message
        : extractTextOutput(item.error)
    return { output: errMsg, isError: true }
  }
  const result = item.result
  if (isRecord(result)) {
    const isError = result.isError === true
    const output =
      result.content !== undefined ? extractTextOutput(result.content) : extractTextOutput(result)
    return { output, isError }
  }
  return {
    output: extractTextOutput(result),
    isError: item.status === 'failed',
  }
}

export type CodexReasoningState = {
  /** Reasoning items whose summary streamed as deltas, with the summary part last seen. */
  streamed: Map<string, number>
}

export function createCodexReasoningState(): CodexReasoningState {
  return { streamed: new Map() }
}

/**
 * Reasoning summaries as `thinking` events: `item/reasoning/summaryTextDelta` while they stream
 * (a new summary part starts a new paragraph), else the `reasoning` item's summary on
 * `item/completed`. Raw reasoning text (`item/reasoning/textDelta`) isn't shown.
 */
export function codexReasoningEvents(
  method: string,
  params: Record<string, unknown>,
  state: CodexReasoningState,
): ChatEvent[] {
  if (method === 'item/reasoning/summaryTextDelta') {
    const delta = typeof params.delta === 'string' ? params.delta : ''
    const itemId = typeof params.itemId === 'string' ? params.itemId : ''
    const part = typeof params.summaryIndex === 'number' ? params.summaryIndex : 0
    const last = state.streamed.get(itemId)
    state.streamed.set(itemId, part)
    if (delta.length === 0) return []
    const text = last !== undefined && last !== part ? `\n\n${delta}` : delta
    return [{ type: 'thinking', text }]
  }
  if (method === 'item/completed' && isRecord(params.item) && params.item.type === 'reasoning') {
    const item = params.item
    if (typeof item.id === 'string' && state.streamed.has(item.id)) return []
    const parts = Array.isArray(item.summary)
      ? item.summary.flatMap((part) =>
          typeof part === 'string'
            ? [part]
            : isRecord(part) && typeof part.text === 'string'
              ? [part.text]
              : [],
        )
      : []
    const text = parts.filter((part) => part.length > 0).join('\n\n')
    return text.length > 0 ? [{ type: 'thinking', text }] : []
  }
  return []
}

export function createCodexProvider(opts: CodexProviderOptions): ChatProvider {
  const bin = opts.bin ?? 'codex'
  const spawnImpl = opts.spawnFn ?? spawn
  const listModels = cachedModelList(
    () => probeCodexModels({ bin, workDir: opts.workDir, spawnFn: spawnImpl }),
    CODEX_MODELS,
  )

  return {
    id: 'codex',
    label: 'Codex',
    listModels,

    detect(): Promise<Detection> {
      return execCliVersion(bin, 'Codex')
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

      const args = buildCodexSpawnArgs(opts.mcp, input.mcpEnv)
      const queue = createEventQueue<ChatEvent>()
      const streamedItemIds = new Set<string>()
      const emittedToolCalls = new Set<string>()
      const emittedToolResults = new Set<string>()
      const reasoning = createCodexReasoningState()

      let resolveTurnDone!: (result: {
        status: 'completed' | 'interrupted' | 'failed'
        error?: string
      }) => void
      const turnDonePromise = new Promise<{
        status: 'completed' | 'interrupted' | 'failed'
        error?: string
      }>((resolve) => {
        resolveTurnDone = resolve
      })

      let turnCompleted = false
      let modelEmitted = false
      let activeThreadId: string | undefined
      let activeTurnId: string | undefined

      const emitModel = (model: unknown) => {
        if (!modelEmitted && typeof model === 'string' && model.length > 0) {
          modelEmitted = true
          queue.push({ type: 'model', model })
        }
      }

      let client: ReturnType<typeof createJsonRpcClient>
      try {
        client = createJsonRpcClient({
          bin,
          args,
          cwd: opts.workDir,
          spawnFn: spawnImpl,
          onServerRequest: handleCodexServerRequest,
          onNotification: (method, params) => {
            if (!isRecord(params)) return

            const thinking = codexReasoningEvents(method, params, reasoning)
            if (thinking.length > 0 || method === 'item/reasoning/summaryTextDelta') {
              for (const event of thinking) queue.push(event)
              return
            }

            if (method === 'turn/started') {
              if (isRecord(params.turn)) {
                if (typeof params.turn.id === 'string') activeTurnId = params.turn.id
                emitModel(params.turn.model)
              }
              return
            }

            if (method === 'item/agentMessage/delta') {
              const delta = typeof params.delta === 'string' ? params.delta : ''
              const itemId = typeof params.itemId === 'string' ? params.itemId : undefined
              if (itemId) streamedItemIds.add(itemId)
              if (delta.length > 0) {
                queue.push({ type: 'text', text: delta })
              }
              return
            }

            if (method === 'item/started' && isRecord(params.item)) {
              const item = params.item
              if (item.type === 'mcpToolCall' && typeof item.id === 'string') {
                if (!emittedToolCalls.has(item.id)) {
                  emittedToolCalls.add(item.id)
                  const toolName =
                    typeof item.tool === 'string' ? stripCorvusPrefix(item.tool) : 'tool'
                  queue.push({
                    type: 'tool_call',
                    id: item.id,
                    name: toolName,
                    input: item.arguments ?? {},
                  })
                }
              }
              return
            }

            if (method === 'item/completed' && isRecord(params.item)) {
              const item = params.item
              if (item.type === 'agentMessage') {
                const itemId = typeof item.id === 'string' ? item.id : undefined
                if (!itemId || !streamedItemIds.has(itemId)) {
                  const text =
                    typeof item.text === 'string' ? item.text : extractTextOutput(item.content)
                  if (text.length > 0) {
                    queue.push({ type: 'text', text })
                  }
                }
                return
              }
              if (item.type === 'mcpToolCall' && typeof item.id === 'string') {
                if (!emittedToolCalls.has(item.id)) {
                  emittedToolCalls.add(item.id)
                  const toolName =
                    typeof item.tool === 'string' ? stripCorvusPrefix(item.tool) : 'tool'
                  queue.push({
                    type: 'tool_call',
                    id: item.id,
                    name: toolName,
                    input: item.arguments ?? {},
                  })
                }
                if (!emittedToolResults.has(item.id)) {
                  emittedToolResults.add(item.id)
                  const { output, isError } = extractCodexMcpResult(item)
                  queue.push({ type: 'tool_result', id: item.id, output, isError })
                }
              }
              return
            }

            if (method === 'turn/completed') {
              const turnObj = isRecord(params.turn) ? params.turn : params
              const rawStatus = typeof turnObj.status === 'string' ? turnObj.status : 'completed'
              const errObj = turnObj.error
              const errMsg =
                typeof errObj === 'string'
                  ? errObj
                  : isRecord(errObj) && typeof errObj.message === 'string'
                    ? errObj.message
                    : undefined
              turnCompleted = true
              if (rawStatus === 'interrupted' || rawStatus === 'cancelled') {
                resolveTurnDone({ status: 'interrupted' })
              } else if (rawStatus === 'failed' || rawStatus === 'error') {
                resolveTurnDone({ status: 'failed', error: errMsg ?? 'Codex turn failed' })
              } else {
                resolveTurnDone({ status: 'completed' })
              }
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

      let aborted = false
      const onAbort = () => {
        aborted = true
        if (activeThreadId && activeTurnId) {
          client.notify('turn/interrupt', { threadId: activeThreadId, turnId: activeTurnId })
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
              clientInfo: { name: 'corvus', version: '0.1.0' },
              capabilities: {},
            },
            INIT_TIMEOUT_MS,
          )
          client.notify('initialized', {})
          if (aborted) return

          const requestedModel = input.model && input.model !== 'default' ? input.model : undefined
          const isResume = input.resume !== undefined
          let threadResult: unknown

          if (isResume && input.resume) {
            try {
              threadResult = await client.request(
                'thread/resume',
                {
                  threadId: input.resume,
                  cwd: opts.workDir,
                  approvalPolicy: 'on-request',
                  sandbox: 'read-only',
                  developerInstructions: input.system,
                  ...(requestedModel ? { model: requestedModel } : {}),
                },
                THREAD_TIMEOUT_MS,
              )
              activeThreadId = input.resume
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
            threadResult = await client.request(
              'thread/start',
              {
                cwd: opts.workDir,
                approvalPolicy: 'on-request',
                sandbox: 'read-only',
                developerInstructions: input.system,
                ...(requestedModel ? { model: requestedModel } : {}),
              },
              THREAD_TIMEOUT_MS,
            )
            const threadObj =
              isRecord(threadResult) && isRecord(threadResult.thread)
                ? threadResult.thread
                : undefined
            const newId =
              (threadObj && typeof threadObj.id === 'string' ? threadObj.id : undefined) ??
              (isRecord(threadResult) && typeof threadResult.threadId === 'string'
                ? threadResult.threadId
                : undefined)
            if (!newId) {
              throw new Error('Codex thread/start returned no thread id')
            }
            activeThreadId = newId
            queue.push({ type: 'session', sessionId: newId })
          }

          if (isRecord(threadResult)) {
            emitModel(threadResult.model)
            if (isRecord(threadResult.thread)) {
              emitModel(threadResult.thread.model)
            }
          }
          if (aborted) return

          const promptText = isResume
            ? input.prompt
            : formatPromptWithHistory(input.prompt, input.history)

          const turnParams: Record<string, unknown> = {
            threadId: activeThreadId,
            input: [{ type: 'text', text: promptText }],
            cwd: opts.workDir,
            approvalPolicy: 'on-request',
          }
          if (requestedModel) turnParams.model = requestedModel
          if (input.effort && input.effort !== 'default') turnParams.effort = input.effort
          if (input.fastMode) turnParams.serviceTier = 'fast'
          // Ask for reasoning summaries (`model_reasoning_summary`); a model without them sends none.
          turnParams.summary = 'auto'

          const turnStartResult = await client.request('turn/start', turnParams, THREAD_TIMEOUT_MS)
          if (isRecord(turnStartResult) && isRecord(turnStartResult.turn)) {
            if (typeof turnStartResult.turn.id === 'string') {
              activeTurnId = turnStartResult.turn.id
            }
            emitModel(turnStartResult.turn.model)
          }

          const exitMonitor = client.waitForExit().then((exit) => {
            if (turnCompleted) return null
            if (exit.error) {
              return {
                status: 'failed' as const,
                error: `Failed to start '${bin}': ${exit.error.message}`,
              }
            }
            if (exit.code !== null && exit.code !== 0) {
              return { status: 'failed' as const, error: `Codex exited with code ${exit.code}` }
            }
            if (exit.signal !== null) {
              return {
                status: 'failed' as const,
                error: `Codex terminated by signal ${exit.signal}`,
              }
            }
            return { status: 'failed' as const, error: 'Codex exited before turn completed' }
          })

          const outcome = await Promise.race([
            turnDonePromise,
            exitMonitor.then((res) => res ?? turnDonePromise),
          ])

          const elapsedMs = Date.now() - startedAt
          if (aborted || input.signal?.aborted) {
            queue.push({ type: 'done', status: 'interrupted', durationMs: elapsedMs })
            return
          }

          if (outcome.status === 'completed') {
            queue.push({ type: 'done', status: 'completed', durationMs: elapsedMs })
            return
          }
          if (outcome.status === 'interrupted') {
            queue.push({ type: 'done', status: 'interrupted', durationMs: elapsedMs })
            return
          }
          const stderrTail = client.stderrTail()
          const error =
            outcome.error && stderrTail
              ? `${outcome.error}\nstderr:\n${stderrTail}`
              : (outcome.error ?? 'Codex turn failed')
          queue.push({ type: 'done', status: 'failed', error, durationMs: elapsedMs })
        } catch (err) {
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
