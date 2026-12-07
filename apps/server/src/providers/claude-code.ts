import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'
import type {
  ChatHistoryMessage,
  ChatProvider,
  CompleteInput,
  CompleteResult,
  Detection,
  McpLaunch,
  ModelOption,
  TurnInput,
} from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'
import { cachedModels, probeClaudeModels } from './claude-models.ts'

const DETECT_TIMEOUT_MS = 5_000
const SIGKILL_GRACE_MS = 3_000
const STDERR_FLUSH_WAIT_MS = 100
const MAX_STDERR_LINES = 200
const STDERR_TAIL_LINES = 20
const MAX_MALFORMED_LINES = 20
const MCP_CORVUS_PREFIX = 'mcp__corvus__'
/** A tool's input grows by at least this many characters between `tool_input` events. */
const TOOL_INPUT_STEP = 1024
const SESSION_NOT_FOUND_RE =
  /no conversation found|session[^.\n]*not found|could not find[^.\n]*session|unknown session|invalid session/i

export type ClaudeCodeProviderOptions = {
  mcp: McpLaunch
  bin?: string
  workDir: string
  spawnFn?: typeof spawn
}

/** Used when Claude Code's model list can't be read (see claude-models.ts). */
export const CLAUDE_CODE_MODELS: readonly ModelOption[] = [
  { id: 'default', label: 'Default', note: 'Your Claude Code setting' },
  { id: 'fable', label: 'Fable', note: 'Most capable; uses the most of your plan limits' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku', note: 'Fastest' },
]

type ResultInfo = {
  subtype: string | undefined
  isError: boolean
  durationMs: number | undefined
  resultText: string | undefined
  sessionId: string | undefined
  errors: string[] | undefined
}

export type StreamState = {
  mcpCorvusIssue: string | undefined
  result: ResultInfo | undefined
  malformedLines: string[]
  reportedModel: string | undefined
  modelEmitted: boolean
  /**
   * Text already emitted from partial-message deltas and not yet matched by the complete
   * `assistant` block that repeats it.
   */
  streamedText: string
  /** The same for thinking: reasoning streamed as `thinking_delta`s, repeated by `assistant`. */
  streamedThinking: string
  /** Tool calls being written, by content block index in the current message. */
  toolInputs: Map<number, { id: string; name: string; chars: number; emitted: number }>
}

export function createStreamState(): StreamState {
  return {
    mcpCorvusIssue: undefined,
    result: undefined,
    malformedLines: [],
    reportedModel: undefined,
    modelEmitted: false,
    streamedText: '',
    streamedThinking: '',
    toolInputs: new Map(),
  }
}

/**
 * `--include-partial-messages` lines: text as it is written, and how far each tool call's input
 * has got (`tool_input`, for progress only; Corvus doesn't store it).
 */
function parseStreamEvent(event: Record<string, unknown>, state: StreamState): ChatEvent[] {
  const index = typeof event.index === 'number' ? event.index : -1
  if (event.type === 'message_start') {
    state.toolInputs.clear()
    return []
  }
  if (event.type === 'content_block_start') {
    const block = isRecord(event.content_block) ? event.content_block : undefined
    if (
      block?.type === 'tool_use' &&
      typeof block.id === 'string' &&
      typeof block.name === 'string'
    ) {
      const name = stripCorvusPrefix(block.name)
      state.toolInputs.set(index, { id: block.id, name, chars: 0, emitted: 0 })
      return [{ type: 'tool_input', id: block.id, name, chars: 0 }]
    }
    return []
  }
  if (event.type === 'content_block_delta') {
    const delta = isRecord(event.delta) ? event.delta : undefined
    if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text.length > 0) {
      state.streamedText += delta.text
      return [{ type: 'text', text: delta.text }]
    }
    // Empty unless the CLI runs with `--thinking-display summarized`.
    if (
      delta?.type === 'thinking_delta' &&
      typeof delta.thinking === 'string' &&
      delta.thinking.length > 0
    ) {
      state.streamedThinking += delta.thinking
      return [{ type: 'thinking', text: delta.thinking }]
    }
    const tool = state.toolInputs.get(index)
    if (tool && delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
      tool.chars += delta.partial_json.length
      if (tool.chars - tool.emitted >= TOOL_INPUT_STEP) {
        tool.emitted = tool.chars
        return [{ type: 'tool_input', id: tool.id, name: tool.name, chars: tool.chars }]
      }
    }
    return []
  }
  if (event.type === 'content_block_stop') {
    state.toolInputs.delete(index)
  }
  return []
}

/**
 * The part of a complete text (or thinking) block that partial-message deltas haven't already
 * emitted.
 */
function unstreamed(
  text: string,
  state: StreamState,
  key: 'streamedText' | 'streamedThinking',
): string {
  const streamed = state[key]
  if (streamed.length === 0) return text
  if (text.startsWith(streamed)) {
    state[key] = ''
    return text.slice(streamed.length)
  }
  if (streamed.startsWith(text)) {
    state[key] = streamed.slice(text.length)
    return ''
  }
  state[key] = ''
  return text
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function getErrnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code
    return typeof code === 'string' ? code : undefined
  }
  return undefined
}

function stripCorvusPrefix(name: string): string {
  return name.startsWith(MCP_CORVUS_PREFIX) ? name.slice(MCP_CORVUS_PREFIX.length) : name
}

function extractToolResultOutput(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const parts: string[] = []
    for (const item of content) {
      if (typeof item === 'string') {
        parts.push(item)
      } else if (isRecord(item) && item.type === 'text' && typeof item.text === 'string') {
        parts.push(item.text)
      }
    }
    return parts.join('\n')
  }
  if (content === null || content === undefined) return ''
  return JSON.stringify(content)
}

function formatPromptWithHistory(prompt: string, history: readonly ChatHistoryMessage[]): string {
  if (history.length === 0) return prompt
  const transcript = history
    .map((msg) => `${msg.role === 'user' ? 'User' : 'Assistant'}:\n${msg.content}`)
    .join('\n\n')
  return `Earlier conversation in this thread:\n\n${transcript}\n\nCurrent user message:\n${prompt}`
}

function killProcessGroup(pid: number | undefined, signal: NodeJS.Signals): void {
  if (pid === undefined) return
  try {
    process.kill(-pid, signal)
  } catch {
    try {
      process.kill(pid, signal)
    } catch {
      // Process already exited.
    }
  }
}

export function parseNdjsonLine(line: string, state: StreamState): ChatEvent[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    state.malformedLines.push(line)
    if (state.malformedLines.length > MAX_MALFORMED_LINES) {
      state.malformedLines.shift()
    }
    return []
  }

  if (!isRecord(parsed) || typeof parsed.type !== 'string') {
    return []
  }

  if (parsed.type === 'system' && parsed.subtype === 'init') {
    if (Array.isArray(parsed.mcp_servers)) {
      for (const server of parsed.mcp_servers) {
        if (isRecord(server) && server.name === 'corvus' && typeof server.status === 'string') {
          if (server.status !== 'connected') {
            const extra =
              typeof server.error === 'string' && server.error.trim().length > 0
                ? ` (${server.error.trim()})`
                : ''
            state.mcpCorvusIssue = `MCP server "corvus" status: ${server.status}${extra}`
          }
        }
      }
    }
    const events: ChatEvent[] = []
    if (!state.modelEmitted && typeof parsed.model === 'string' && parsed.model.length > 0) {
      state.modelEmitted = true
      state.reportedModel = parsed.model
      events.push({ type: 'model', model: parsed.model })
    }
    return events
  }

  if (parsed.type === 'stream_event') {
    return isRecord(parsed.event) ? parseStreamEvent(parsed.event, state) : []
  }

  if (parsed.type === 'assistant') {
    const message = isRecord(parsed.message) ? parsed.message : undefined
    const content = Array.isArray(message?.content) ? message.content : []
    const events: ChatEvent[] = []
    const reportedModel =
      (message && typeof message.model === 'string' && message.model.length > 0
        ? message.model
        : undefined) ??
      (typeof parsed.model === 'string' && parsed.model.length > 0 ? parsed.model : undefined)
    if (!state.modelEmitted && reportedModel) {
      state.modelEmitted = true
      state.reportedModel = reportedModel
      events.push({ type: 'model', model: reportedModel })
    }
    for (const block of content) {
      if (!isRecord(block) || typeof block.type !== 'string') continue
      if (block.type === 'text' && typeof block.text === 'string') {
        const text = unstreamed(block.text, state, 'streamedText')
        if (text.length > 0) {
          events.push({ type: 'text', text })
        }
      } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
        // `redacted_thinking` blocks carry no readable text and emit nothing.
        const text = unstreamed(block.thinking, state, 'streamedThinking')
        if (text.length > 0) {
          events.push({ type: 'thinking', text })
        }
      } else if (
        block.type === 'tool_use' &&
        typeof block.id === 'string' &&
        typeof block.name === 'string'
      ) {
        events.push({
          type: 'tool_call',
          id: block.id,
          name: stripCorvusPrefix(block.name),
          input: block.input,
        })
      }
    }
    return events
  }

  if (parsed.type === 'user') {
    const message = isRecord(parsed.message) ? parsed.message : undefined
    const content = Array.isArray(message?.content) ? message.content : []
    const events: ChatEvent[] = []
    for (const block of content) {
      if (!isRecord(block) || block.type !== 'tool_result') continue
      if (typeof block.tool_use_id !== 'string') continue
      events.push({
        type: 'tool_result',
        id: block.tool_use_id,
        output: extractToolResultOutput(block.content),
        isError: block.is_error === true,
      })
    }
    return events
  }

  if (parsed.type === 'result') {
    const errors = Array.isArray(parsed.errors)
      ? parsed.errors.filter((item): item is string => typeof item === 'string')
      : undefined
    state.result = {
      subtype: typeof parsed.subtype === 'string' ? parsed.subtype : undefined,
      isError: parsed.is_error === true,
      durationMs: typeof parsed.duration_ms === 'number' ? parsed.duration_ms : undefined,
      resultText: typeof parsed.result === 'string' ? parsed.result : undefined,
      sessionId: typeof parsed.session_id === 'string' ? parsed.session_id : undefined,
      errors: errors && errors.length > 0 ? errors : undefined,
    }
    return []
  }

  return []
}

function buildFailureError(params: {
  bin: string
  spawnError: Error | null
  exitCode: number | null
  exitSignal: NodeJS.Signals | null
  state: StreamState
  stderrLines: readonly string[]
  resumedSessionId: string | undefined
  expectedSessionId: string
}): string {
  const {
    bin,
    spawnError,
    exitCode,
    exitSignal,
    state,
    stderrLines,
    resumedSessionId,
    expectedSessionId,
  } = params
  const parts: string[] = []

  const stderrTail = stderrLines
    .filter((line) => line.trim().length > 0)
    .slice(-STDERR_TAIL_LINES)
    .join('\n')

  const resultText = state.result?.resultText?.trim()
  const resultErrors = state.result?.errors?.map((e) => e.trim()).filter((e) => e.length > 0)

  const combinedText = [resultText ?? '', ...(resultErrors ?? []), stderrTail].join('\n')
  if (resumedSessionId !== undefined && SESSION_NOT_FOUND_RE.test(combinedText)) {
    parts.push(`Session '${resumedSessionId}' not found`)
  }

  if (spawnError) {
    parts.push(`Failed to start '${bin}': ${spawnError.message}`)
  }

  if (resultText && resultText.length > 0) {
    parts.push(resultText)
  }

  if (resultErrors && resultErrors.length > 0) {
    const joined = resultErrors.join('; ')
    if (!resultText?.includes(joined)) {
      parts.push(joined)
    }
  }

  if (state.result?.subtype && state.result.subtype !== 'success') {
    parts.push(`result subtype: ${state.result.subtype}`)
  } else if (!state.result && !spawnError) {
    parts.push('Claude Code exited without a result event')
  }

  if (state.mcpCorvusIssue) {
    parts.push(state.mcpCorvusIssue)
  }

  if (state.result?.sessionId && state.result.sessionId !== expectedSessionId) {
    parts.push(`session_id mismatch (expected ${expectedSessionId}, got ${state.result.sessionId})`)
  }

  if (exitCode !== null && exitCode !== 0) {
    parts.push(`exit code ${exitCode}`)
  } else if (exitSignal !== null) {
    parts.push(`terminated by signal ${exitSignal}`)
  }

  if (state.malformedLines.length > 0) {
    parts.push(
      `malformed stdout (${state.malformedLines.length} line${state.malformedLines.length === 1 ? '' : 's'}): ${state.malformedLines.slice(-3).join(' | ')}`,
    )
  }

  const summary = parts.length > 0 ? parts.join('; ') : 'Claude Code turn failed'
  if (stderrTail.length > 0) {
    return `${summary}\nstderr:\n${stderrTail}`
  }
  return summary
}

function waitWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolveWait) => {
    const timer = setTimeout(resolveWait, timeoutMs)
    promise.finally(() => {
      clearTimeout(timer)
      resolveWait()
    })
  })
}

export function createClaudeCodeProvider(opts: ClaudeCodeProviderOptions): ChatProvider {
  const bin = opts.bin ?? 'claude'
  const spawnImpl = opts.spawnFn ?? spawn
  const { listModels, fastModeUnavailable } = cachedModels(
    () => probeClaudeModels({ bin, workDir: opts.workDir, spawnFn: spawnImpl }),
    CLAUDE_CODE_MODELS,
  )

  return {
    id: 'claude-code',
    label: 'Claude Code',
    listModels,
    fastModeUnavailable,

    detect(): Promise<Detection> {
      return new Promise<Detection>((resolveDetection) => {
        execFile(bin, ['--version'], { timeout: DETECT_TIMEOUT_MS }, (error, stdout, stderr) => {
          if (error) {
            if (getErrnoCode(error) === 'ENOENT') {
              resolveDetection({
                available: false,
                detail: `Claude Code CLI ('${bin}') not found in PATH`,
              })
              return
            }
            const stderrText = stderr.trim()
            resolveDetection({
              available: false,
              detail: stderrText
                ? `Failed to run '${bin} --version': ${stderrText}`
                : `Failed to run '${bin} --version': ${error.message}`,
            })
            return
          }
          const version = stdout.trim() || stderr.trim() || 'available'
          resolveDetection({ available: true, detail: version })
        })
      })
    },

    complete(input: CompleteInput): Promise<CompleteResult> {
      return claudeComplete({ bin, spawnFn: spawnImpl, workDir: opts.workDir }, input)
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

      const sessionId = input.resume ?? randomUUID()
      const isResume = input.resume !== undefined
      // Sent on stdin, not as an argument: Linux caps one argument at 128 KiB, and a long paste
      // or a replayed history can pass that (spawn E2BIG).
      const prompt = isResume ? input.prompt : formatPromptWithHistory(input.prompt, input.history)

      const mcpConfig = JSON.stringify({
        mcpServers: {
          corvus: {
            command: opts.mcp.command,
            args: opts.mcp.args,
            env: { ...opts.mcp.env, ...input.mcpEnv },
          },
        },
      })

      const args: string[] = [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        '--include-partial-messages',
        // Without it, thinking blocks arrive with empty text (display "updates").
        '--thinking-display',
        'summarized',
        '--mcp-config',
        mcpConfig,
        '--strict-mcp-config',
        '--tools',
        '',
        '--allowedTools',
        'mcp__corvus__*',
        '--setting-sources',
        '',
        '--append-system-prompt',
        input.system,
      ]

      if (input.model && input.model !== 'default') {
        args.push('--model', input.model)
      }

      if (input.effort && input.effort !== 'default') {
        args.push('--effort', input.effort)
      }

      if (input.fastMode) {
        args.push('--fast-mode', 'on')
      }

      if (isResume) {
        args.push('--resume', sessionId)
      } else {
        args.push('--session-id', sessionId)
      }

      let child: ReturnType<typeof spawn>
      try {
        child = spawnImpl(bin, args, {
          cwd: opts.workDir,
          stdio: ['pipe', 'pipe', 'pipe'],
          detached: true,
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

      let exited = false
      let exitCode: number | null = null
      let exitSignal: NodeJS.Signals | null = null
      let spawnError: Error | null = null
      let killTimer: ReturnType<typeof setTimeout> | undefined

      const clearKillTimer = () => {
        if (killTimer !== undefined) {
          clearTimeout(killTimer)
          killTimer = undefined
        }
      }

      const exitPromise = new Promise<void>((resolveExit) => {
        const finish = () => {
          if (!exited) {
            exited = true
            clearKillTimer()
            resolveExit()
          }
        }
        child.once('exit', (code, sig) => {
          exitCode = code
          exitSignal = sig
          finish()
        })
        child.once('error', (err) => {
          spawnError = err
          finish()
        })
      })

      // A CLI that exits before reading its prompt closes the pipe; its exit reports why.
      child.stdin?.on('error', () => {})
      child.stdin?.end(prompt)

      const terminateChild = () => {
        if (exited) return
        killProcessGroup(child.pid, 'SIGTERM')
        if (killTimer === undefined) {
          killTimer = setTimeout(() => {
            killTimer = undefined
            if (!exited) {
              killProcessGroup(child.pid, 'SIGKILL')
            }
          }, SIGKILL_GRACE_MS)
        }
      }

      const stderrLines: string[] = []
      let stderrPending = ''
      const stderrDecoder = new StringDecoder('utf8')
      const stderrDone = new Promise<void>((resolveStderr) => {
        if (!child.stderr) {
          resolveStderr()
          return
        }
        child.stderr.on('data', (chunk: Buffer | string) => {
          stderrPending += typeof chunk === 'string' ? chunk : stderrDecoder.write(chunk)
          const parts = stderrPending.split(/\r?\n/)
          stderrPending = parts.pop() ?? ''
          for (const line of parts) {
            stderrLines.push(line)
            if (stderrLines.length > MAX_STDERR_LINES) {
              stderrLines.shift()
            }
          }
        })
        child.stderr.once('end', () => {
          stderrPending += stderrDecoder.end()
          if (stderrPending.length > 0) {
            stderrLines.push(stderrPending)
            if (stderrLines.length > MAX_STDERR_LINES) {
              stderrLines.shift()
            }
            stderrPending = ''
          }
          resolveStderr()
        })
        child.stderr.once('close', () => resolveStderr())
        child.stderr.once('error', () => resolveStderr())
      })

      let aborted = false
      const onAbort = () => {
        aborted = true
        terminateChild()
      }
      input.signal?.addEventListener('abort', onAbort, { once: true })
      if (input.signal?.aborted) {
        onAbort()
      }

      const state = createStreamState()

      try {
        if (!isResume) {
          yield { type: 'session', sessionId }
        }

        if (child.stdout && !aborted) {
          const stdoutDecoder = new StringDecoder('utf8')
          let lineBuffer = ''

          try {
            for await (const rawChunk of child.stdout) {
              if (aborted) break
              lineBuffer +=
                typeof rawChunk === 'string'
                  ? rawChunk
                  : Buffer.isBuffer(rawChunk)
                    ? stdoutDecoder.write(rawChunk)
                    : stdoutDecoder.write(Buffer.from(rawChunk))
              let newlineIdx = lineBuffer.indexOf('\n')
              while (newlineIdx !== -1) {
                const line = lineBuffer.slice(0, newlineIdx).trim()
                lineBuffer = lineBuffer.slice(newlineIdx + 1)
                if (line.length > 0) {
                  const events = parseNdjsonLine(line, state)
                  for (const event of events) {
                    if (aborted) break
                    yield event
                  }
                }
                if (aborted) break
                newlineIdx = lineBuffer.indexOf('\n')
              }
              if (aborted) break
            }

            if (!aborted) {
              lineBuffer += stdoutDecoder.end()
              const trailing = lineBuffer.trim()
              if (trailing.length > 0) {
                const events = parseNdjsonLine(trailing, state)
                for (const event of events) {
                  if (aborted) break
                  yield event
                }
              }
            }
          } catch {
            // Stream errors on abort or spawn failure are handled below via exitPromise/spawnError.
          }
        }

        await exitPromise
        await waitWithTimeout(stderrDone, STDERR_FLUSH_WAIT_MS)

        const elapsedMs = Date.now() - startedAt
        if (aborted || input.signal?.aborted) {
          yield { type: 'done', status: 'interrupted', durationMs: elapsedMs }
          return
        }

        if (
          spawnError === null &&
          exitCode === 0 &&
          state.result?.subtype === 'success' &&
          !state.result.isError
        ) {
          yield {
            type: 'done',
            status: 'completed',
            durationMs: state.result.durationMs ?? elapsedMs,
          }
          return
        }

        const error = buildFailureError({
          bin,
          spawnError,
          exitCode,
          exitSignal,
          state,
          stderrLines,
          resumedSessionId: input.resume,
          expectedSessionId: sessionId,
        })
        yield {
          type: 'done',
          status: 'failed',
          error,
          durationMs: state.result?.durationMs ?? elapsedMs,
        }
      } finally {
        input.signal?.removeEventListener('abort', onAbort)
        if (!exited) {
          terminateChild()
          child.stdout?.destroy()
          child.stderr?.destroy()
          await exitPromise
        }
        clearKillTimer()
      }
    },
  }
}

const COMPLETE_TIMEOUT_MS = 15 * 60_000

/**
 * `claude -p` with no tools, no MCP servers, no settings and no saved session; the message goes
 * in as stream-json so it can carry images. Resolves with the result's text.
 */
export async function claudeComplete(
  opts: { bin: string; spawnFn: typeof spawn; workDir: string },
  input: CompleteInput,
): Promise<CompleteResult> {
  await mkdir(opts.workDir, { recursive: true })
  const args = [
    '-p',
    '--tools',
    '',
    '--strict-mcp-config',
    '--setting-sources',
    '',
    '--no-session-persistence',
    '--system-prompt',
    input.system,
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
  ]
  if (input.model && input.model !== 'default') args.push('--model', input.model)
  const content = [
    ...(input.images ?? []).map((image) => ({
      type: 'image',
      source: {
        type: 'base64',
        media_type: image.mediaType,
        data: Buffer.from(image.data).toString('base64'),
      },
    })),
    { type: 'text', text: input.text },
  ]
  const message = JSON.stringify({ type: 'user', message: { role: 'user', content } })
  // A Claude Code session's own marker would make the child refuse to start inside it.
  const env = { ...process.env }
  delete env.CLAUDECODE

  return await new Promise<CompleteResult>((resolveResult, reject) => {
    let child: ReturnType<typeof spawn>
    try {
      child = opts.spawnFn(opts.bin, args, {
        cwd: opts.workDir,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: true,
      })
    } catch (err) {
      reject(
        new Error(
          `Failed to start '${opts.bin}': ${err instanceof Error ? err.message : String(err)}`,
        ),
      )
      return
    }
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr = (stderr + chunk.toString()).slice(-4000)
    })
    const timer = setTimeout(() => {
      killProcessGroup(child.pid, 'SIGKILL')
    }, input.timeoutMs ?? COMPLETE_TIMEOUT_MS)
    const onAbort = () => killProcessGroup(child.pid, 'SIGTERM')
    input.signal?.addEventListener('abort', onAbort, { once: true })
    child.once('error', (err) => {
      clearTimeout(timer)
      reject(
        getErrnoCode(err) === 'ENOENT'
          ? new Error(`Claude Code CLI ('${opts.bin}') not found in PATH`)
          : err,
      )
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      let model: string | null = null
      let result: Record<string, unknown> | null = null
      for (const line of stdout.split('\n')) {
        let event: unknown
        try {
          event = JSON.parse(line)
        } catch {
          continue
        }
        if (!isRecord(event)) continue
        if (event.type === 'system' && typeof event.model === 'string') model = event.model
        if (event.type === 'result') result = event
      }
      if (input.signal?.aborted) {
        reject(new Error('Cancelled'))
        return
      }
      if (!result || result.is_error === true || typeof result.result !== 'string') {
        const why =
          (result && typeof result.result === 'string' && result.result) ||
          stderr.trim().split('\n').slice(-3).join('\n') ||
          `exit code ${code}`
        reject(new Error(`Claude Code failed: ${why}`))
        return
      }
      resolveResult({
        text: result.result,
        model,
        costUsd: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null,
      })
    })
    child.stdin?.end(`${message}\n`)
  })
}
