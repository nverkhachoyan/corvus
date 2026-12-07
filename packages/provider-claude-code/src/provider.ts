import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'
import {
  collectStderr,
  execCliVersion,
  formatPromptWithHistory,
  killProcessGroup,
  SIGKILL_GRACE_MS,
  STDERR_FLUSH_WAIT_MS,
  waitWithTimeout,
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
import { buildTurnArgs } from './args.ts'
import { claudeComplete } from './complete.ts'
import { cachedModels, probeClaudeModels } from './models.ts'
import { buildFailureError, createStreamState, parseNdjsonLine } from './stream.ts'

export type ClaudeCodeProviderOptions = {
  mcp: McpLaunch
  bin?: string
  workDir: string
  spawnFn?: typeof spawn
}

export const CLAUDE_CODE_MODELS: readonly ModelOption[] = [
  { id: 'default', label: 'Default', note: 'Your Claude Code setting' },
  { id: 'fable', label: 'Fable', note: 'Most capable; uses the most of your plan limits' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku', note: 'Fastest' },
]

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
      return execCliVersion(bin, 'Claude Code')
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
      // Sent on stdin, not as an argument: Linux caps one argument at 128 KiB (spawn E2BIG).
      const prompt = isResume ? input.prompt : formatPromptWithHistory(input.prompt, input.history)
      const args = buildTurnArgs({ mcp: opts.mcp, input, sessionId, isResume })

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

      const stderr = collectStderr(child)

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
            // Stream errors on abort or spawn failure are handled via exitPromise/spawnError.
          }
        }

        await exitPromise
        await waitWithTimeout(stderr.done, STDERR_FLUSH_WAIT_MS)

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
          stderrTail: stderr.tail(),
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
