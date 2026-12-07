import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { pickProvider } from '@corvus/provider-core/registry'
import type { ChatProvider } from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import { createThread, getThread, listThreads, updateThread } from '../chat/threads.ts'
import { runChatTurn } from '../chat/turn.ts'
import { defaultMcpLaunch, listProviders } from '../providers.ts'
import { type CliIo, errorMessage, type NotebookResolver, resolveDataDir, USAGE } from './args.ts'

const CHAT_OPTIONS = {
  provider: { type: 'string' },
  model: { type: 'string' },
  effort: { type: 'string' },
  fast: { type: 'boolean' },
  thread: { type: 'string' },
} as const

type ChatOptionValues = ReturnType<
  typeof parseArgs<{ options: typeof CHAT_OPTIONS; allowPositionals: true }>
>['values']

type PreparedChatSession = {
  provider: ChatProvider
  threadId: string
  modelOpt: string | undefined
  effortOpt: string | undefined
  fastOpt: boolean | undefined
}

function availableProviders(io: CliIo): readonly ChatProvider[] {
  if (io.providers) return io.providers
  const dataDir = resolveDataDir(io)
  return listProviders({ mcp: defaultMcpLaunch(dataDir), workDir: join(dataDir, 'harness') })
}

export async function resolveProvider(io: CliIo, preferredId?: string): Promise<ChatProvider> {
  return pickProvider(availableProviders(io), preferredId)
}

function formatModelOption(m: {
  id: string
  resolved?: string
  efforts?: string[]
  fastMode?: boolean
}): string {
  const details: string[] = []
  if (m.resolved && m.id === 'default') {
    details.push(m.resolved)
  }
  if (m.efforts && m.efforts.length > 0) {
    const effortText =
      m.efforts.length === 1
        ? `effort ${m.efforts[0]}`
        : `effort ${m.efforts[0]}..${m.efforts[m.efforts.length - 1]}`
    details.push(effortText)
  }
  if (m.fastMode) {
    details.push('fast')
  }
  return details.length > 0 ? `${m.id} (${details.join('; ')})` : m.id
}

function parseChatArgs(
  args: string[],
  io: CliIo,
): ReturnType<typeof parseArgs<{ options: typeof CHAT_OPTIONS; allowPositionals: true }>> | null {
  try {
    return parseArgs({ args, options: CHAT_OPTIONS, allowPositionals: true })
  } catch (err) {
    io.err(errorMessage(err))
    return null
  }
}

async function prepareChatSession(
  values: ChatOptionValues,
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<PreparedChatSession | { exitCode: number }> {
  let existingThread = null
  if (values.thread) {
    existingThread = getThread(db, values.thread)
    if (!existingThread) {
      io.err(`Unknown thread: ${values.thread}`)
      return { exitCode: 1 }
    }
  }

  let provider: ChatProvider
  try {
    provider = await resolveProvider(io, values.provider ?? existingThread?.provider ?? undefined)
  } catch (err) {
    io.err(errorMessage(err))
    return { exitCode: 1 }
  }

  const switchingProvider =
    existingThread !== null &&
    existingThread.provider !== null &&
    existingThread.provider !== provider.id

  const models = await provider.listModels()
  if (values.model !== undefined && !models.some((m) => m.id === values.model)) {
    const known = models.map((m) => m.id).join(', ')
    io.err(`Invalid model "${values.model}". Available models: ${known}`)
    return { exitCode: 2 }
  }

  const effectiveModelId = switchingProvider
    ? (values.model ?? 'default')
    : (values.model ?? existingThread?.model ?? 'default')
  const effectiveModel = models.find((m) => m.id === effectiveModelId)

  if (values.effort !== undefined && values.effort !== 'default') {
    const allowedEfforts = effectiveModel?.efforts ?? []
    if (!allowedEfforts.includes(values.effort)) {
      io.err(`Invalid effort "${values.effort}" for model "${effectiveModelId}".`)
      return { exitCode: 2 }
    }
  }

  if (values.fast) {
    if (!effectiveModel?.fastMode) {
      io.err(`Model "${effectiveModelId}" does not support fast mode.`)
      return { exitCode: 2 }
    }
    const blockedReason = provider.fastModeUnavailable ? await provider.fastModeUnavailable() : null
    if (blockedReason) {
      io.err(`Fast mode is unavailable: ${blockedReason}`)
      return { exitCode: 2 }
    }
  }

  const modelOpt = values.model
  const savedModel = modelOpt === 'default' ? null : (modelOpt ?? null)
  const effortOpt = values.effort
  const savedEffort = effortOpt === 'default' ? null : (effortOpt ?? null)
  const fastOpt = values.fast

  let threadId: string
  if (existingThread) {
    threadId = existingThread.id
    const updates: Parameters<typeof updateThread>[2] = {}
    if (switchingProvider) {
      updates.provider = provider.id
      updates.providerSession = null
      updates.model = modelOpt !== undefined ? savedModel : null
      updates.effort = effortOpt !== undefined ? savedEffort : null
      updates.fastMode = fastOpt ?? false
    } else {
      if (modelOpt !== undefined) updates.model = savedModel
      if (effortOpt !== undefined) updates.effort = savedEffort
      if (fastOpt !== undefined) updates.fastMode = fastOpt
    }
    if (Object.keys(updates).length > 0) {
      updateThread(db, threadId, updates)
    }
  } else {
    const notebookId = notebook()
    if (!notebookId) return { exitCode: 1 }
    const newThread = createThread(db, {
      notebookId,
      provider: provider.id,
      model: savedModel,
      effort: savedEffort,
      fastMode: fastOpt ?? false,
    })
    threadId = newThread.id
  }

  return { provider, threadId, modelOpt, effortOpt, fastOpt }
}

function createTurnPrinter(io: CliIo) {
  let lineBuffer = ''
  let reportedModel: string | undefined

  return {
    onEvent(event: ChatEvent): void {
      if (event.type === 'model') {
        reportedModel = event.model
      } else if (event.type === 'text') {
        lineBuffer += event.text
        const lines = lineBuffer.split('\n')
        lineBuffer = lines.pop() ?? ''
        for (const l of lines) {
          io.out(l)
        }
      } else if (event.type === 'tool_call') {
        if (lineBuffer.length > 0) {
          io.out(lineBuffer)
          lineBuffer = ''
        }
        const inputStr = JSON.stringify(event.input)
        const truncated = inputStr.length > 120 ? inputStr.slice(0, 120) : inputStr
        io.out(`  → ${event.name} ${truncated}`)
      }
    },
    flush(): void {
      if (lineBuffer.length > 0) {
        io.out(lineBuffer)
        lineBuffer = ''
      }
    },
    formatStatus(threadId: string, result: Awaited<ReturnType<typeof runChatTurn>>): string {
      const finalModel = reportedModel ?? result.model
      const parts = [`thread ${threadId}`]
      if (finalModel) parts.push(finalModel)
      if (result.effort && result.effort !== 'default') parts.push(result.effort)
      if (result.fastMode) parts.push('fast')
      parts.push(result.status)
      return `[${parts.join(' · ')}]`
    },
  }
}

export async function runAsk(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<number> {
  const parsed = parseChatArgs(args, io)
  if (!parsed) return 2

  if (parsed.positionals.length === 0) {
    io.err(
      'Usage: corvus ask <question...> [--provider <id>] [--model <id>] [--effort <level>] [--fast] [--thread <id>]',
    )
    return 2
  }

  const question = parsed.positionals.join(' ')
  const session = await prepareChatSession(parsed.values, db, io, notebook)
  if ('exitCode' in session) return session.exitCode

  const { provider, threadId, modelOpt, effortOpt, fastOpt } = session
  const printer = createTurnPrinter(io)
  try {
    const result = await runChatTurn(db, provider, threadId, question, {
      signal: io.signal,
      model: modelOpt,
      effort: effortOpt,
      fastMode: fastOpt,
      onEvent: printer.onEvent,
    })

    printer.flush()
    io.out(printer.formatStatus(threadId, result))

    if (result.status !== 'completed') {
      if (result.error) {
        io.err(result.error)
      }
      return 1
    }
    return 0
  } catch (err) {
    printer.flush()
    io.err(errorMessage(err))
    return 1
  }
}

async function runInteractiveChat(
  db: DatabaseSync,
  provider: ChatProvider,
  threadId: string,
  io: CliIo,
  model?: string,
  effort?: string,
  fastMode?: boolean,
): Promise<number> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  let isClosed = false
  rl.on('close', () => {
    isClosed = true
  })

  let turnAbort: AbortController | null = null

  rl.on('SIGINT', () => {
    if (turnAbort) {
      turnAbort.abort()
    } else {
      rl.close()
    }
  })

  function askUser(): Promise<string | null> {
    return new Promise((resolve) => {
      if (isClosed) return resolve(null)
      const onClose = () => resolve(null)
      rl.once('close', onClose)
      rl.question('you> ', (answer) => {
        rl.removeListener('close', onClose)
        resolve(answer)
      })
    })
  }

  try {
    while (true) {
      const line = await askUser()
      if (line === null) break
      const trimmed = line.trim()
      if (trimmed === '/exit') break
      if (trimmed === '') continue

      turnAbort = new AbortController()
      try {
        const printer = createTurnPrinter(io)
        const result = await runChatTurn(db, provider, threadId, trimmed, {
          signal: turnAbort.signal,
          model,
          effort,
          fastMode,
          onEvent: printer.onEvent,
        })
        printer.flush()
        io.out(printer.formatStatus(threadId, result))
        if (result.status !== 'completed' && result.error) {
          io.err(result.error)
        }
      } catch (err) {
        io.err(errorMessage(err))
      } finally {
        turnAbort = null
      }
    }
  } finally {
    rl.close()
  }

  return 0
}

export async function runChat(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<number> {
  const parsed = parseChatArgs(args, io)
  if (!parsed) return 2

  const session = await prepareChatSession(parsed.values, db, io, notebook)
  if ('exitCode' in session) return session.exitCode

  return runInteractiveChat(
    db,
    session.provider,
    session.threadId,
    io,
    session.modelOpt,
    session.effortOpt,
    session.fastOpt,
  )
}

export function runThreads(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): number {
  let parsed: ReturnType<
    typeof parseArgs<{
      options: {
        limit: { type: 'string' }
      }
      allowPositionals: true
    }>
  >
  try {
    parsed = parseArgs({
      args,
      options: {
        limit: { type: 'string' },
      },
      allowPositionals: true,
    })
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }

  if (parsed.positionals.length > 0) {
    io.err('Usage: corvus threads [--limit <n>]')
    return 2
  }

  let limit: number | undefined
  if (parsed.values.limit !== undefined) {
    limit = Number(parsed.values.limit)
    if (!Number.isInteger(limit) || limit <= 0) {
      io.err(`Limit must be a positive integer, got ${parsed.values.limit}`)
      return 2
    }
  }

  const notebookId = notebook()
  if (!notebookId) return 1
  try {
    const threads = listThreads(db, notebookId, limit)
    for (const t of threads) {
      const providerStr = t.provider ?? 'none'
      const titleStr = t.title ?? '(untitled)'
      io.out(`${t.id}  ${t.createdAt}  ${providerStr}  ${titleStr}`)
    }
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  return 0
}

export async function runProviders(args: string[], io: CliIo): Promise<number> {
  if (args.length > 0) {
    io.err(USAGE)
    return 2
  }
  for (const provider of availableProviders(io)) {
    const { available, detail } = await provider.detect()
    const models = await provider.listModels({ probe: available })
    const modelsStr = models.map(formatModelOption).join(', ')
    io.out(
      `${provider.id}  ${available ? 'available' : 'unavailable'}  ${detail}  models: ${modelsStr}`,
    )
    if (available && provider.fastModeUnavailable) {
      const reason = await provider.fastModeUnavailable()
      if (reason) {
        io.out(`fast mode unavailable: ${reason}`)
      }
    }
  }
  return 0
}
