import { type ChildProcess, spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import {
  collectStderr,
  isRecord,
  killProcessGroup,
  SIGKILL_GRACE_MS,
  STDERR_FLUSH_WAIT_MS,
  waitWithTimeout,
} from './process.ts'

// 'exit' can fire before the last replies have been read off stdout, so pending requests wait
// this long for stdout to end before they are failed.
const STDOUT_DRAIN_WAIT_MS = 2_000

export class JsonRpcError extends Error {
  readonly code: number
  readonly data?: unknown

  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.name = 'JsonRpcError'
    this.code = code
    this.data = data
  }
}

export type JsonRpcServerRequestHandler = (
  method: string,
  params: unknown,
) => Promise<unknown> | unknown

type JsonRpcNotificationHandler = (method: string, params: unknown) => void

export type JsonRpcClientOptions = {
  bin: string
  args: readonly string[]
  cwd: string
  env?: NodeJS.ProcessEnv
  spawnFn?: typeof spawn
  onNotification?: JsonRpcNotificationHandler
  onServerRequest?: JsonRpcServerRequestHandler
}

type PendingRequest = {
  method: string
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  timer?: ReturnType<typeof setTimeout>
}

export type JsonRpcClient = {
  readonly child: ChildProcess
  request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown>
  notify(method: string, params?: unknown): void
  stderrTail(): string
  waitForExit(): Promise<{
    code: number | null
    signal: NodeJS.Signals | null
    error: Error | null
  }>
  close(): Promise<void>
}

export function createJsonRpcClient(opts: JsonRpcClientOptions): JsonRpcClient {
  const spawnImpl = opts.spawnFn ?? spawn
  const child = spawnImpl(opts.bin, [...opts.args], {
    cwd: opts.cwd,
    env: opts.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  })

  const stderr = collectStderr(child)
  const stdoutDone = new Promise<void>((resolveStdout) => {
    if (!child.stdout) {
      resolveStdout()
      return
    }
    child.stdout.once('end', () => resolveStdout())
    child.stdout.once('close', () => resolveStdout())
  })
  const pending = new Map<number, PendingRequest>()
  let nextId = 1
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

  const rejectAllPending = (reason: string) => {
    for (const [id, entry] of pending) {
      if (entry.timer !== undefined) clearTimeout(entry.timer)
      pending.delete(id)
      entry.reject(new Error(`${entry.method} failed: ${reason}`))
    }
  }

  const exitPromise = new Promise<{
    code: number | null
    signal: NodeJS.Signals | null
    error: Error | null
  }>((resolveExit) => {
    const finish = () => {
      if (!exited) {
        exited = true
        clearKillTimer()
        const tail = stderr.tail(5)
        const base = spawnError
          ? spawnError.message
          : exitCode !== null
            ? `process exited with code ${exitCode}`
            : exitSignal !== null
              ? `process terminated by signal ${exitSignal}`
              : 'process exited'
        rejectAllPending(tail ? `${base} (${tail})` : base)
        resolveExit({ code: exitCode, signal: exitSignal, error: spawnError })
      }
    }
    child.once('exit', (code, sig) => {
      exitCode = code
      exitSignal = sig
      void waitWithTimeout(stdoutDone, STDOUT_DRAIN_WAIT_MS).then(finish)
    })
    child.once('error', (err) => {
      spawnError = err
      finish()
    })
  })

  child.stdin?.on('error', () => {
    // Broken pipe during teardown is surfaced via exitPromise.
  })

  const writeJson = (payload: Record<string, unknown>): void => {
    if (exited || !child.stdin || child.stdin.destroyed) {
      return
    }
    try {
      child.stdin.write(`${JSON.stringify(payload)}\n`)
    } catch {
      // Process tearing down.
    }
  }

  const handleLine = (line: string) => {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      return
    }
    if (!isRecord(parsed)) return

    const id =
      typeof parsed.id === 'number' || typeof parsed.id === 'string' ? parsed.id : undefined
    const method = typeof parsed.method === 'string' ? parsed.method : undefined

    if (id !== undefined && method === undefined) {
      const numericId = typeof id === 'number' ? id : Number(id)
      const entry = pending.get(numericId)
      if (!entry) return
      if (entry.timer !== undefined) clearTimeout(entry.timer)
      pending.delete(numericId)
      if (isRecord(parsed.error)) {
        const code = typeof parsed.error.code === 'number' ? parsed.error.code : -32000
        const message =
          typeof parsed.error.message === 'string' ? parsed.error.message : 'JSON-RPC error'
        entry.reject(new JsonRpcError(code, message, parsed.error.data))
      } else {
        entry.resolve(parsed.result)
      }
      return
    }

    if (id !== undefined && method !== undefined) {
      const params = parsed.params
      const handler = opts.onServerRequest
      if (!handler) {
        writeJson({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not supported: ${method}` },
        })
        return
      }
      Promise.resolve()
        .then(() => handler(method, params))
        .then(
          (result) => {
            writeJson({ jsonrpc: '2.0', id, result: result ?? {} })
          },
          (err: unknown) => {
            if (err instanceof JsonRpcError) {
              writeJson({
                jsonrpc: '2.0',
                id,
                error: {
                  code: err.code,
                  message: err.message,
                  ...(err.data !== undefined ? { data: err.data } : {}),
                },
              })
            } else {
              const message = err instanceof Error ? err.message : String(err)
              writeJson({
                jsonrpc: '2.0',
                id,
                error: { code: -32000, message },
              })
            }
          },
        )
      return
    }

    if (method !== undefined) {
      opts.onNotification?.(method, parsed.params)
    }
  }

  if (child.stdout) {
    const decoder = new StringDecoder('utf8')
    let buffer = ''
    child.stdout.on('data', (chunk: Buffer | string) => {
      buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk)
      let newlineIdx = buffer.indexOf('\n')
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).trim()
        buffer = buffer.slice(newlineIdx + 1)
        if (line.length > 0) handleLine(line)
        newlineIdx = buffer.indexOf('\n')
      }
    })
    child.stdout.on('end', () => {
      buffer += decoder.end()
      const trailing = buffer.trim()
      if (trailing.length > 0) handleLine(trailing)
      buffer = ''
    })
    child.stdout.on('error', () => {
      // Surfaced via exitPromise.
    })
  }

  const terminate = () => {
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

  return {
    child,

    request(method: string, params?: unknown, timeoutMs?: number): Promise<unknown> {
      if (exited) {
        return Promise.reject(new Error(`${method} failed: process already exited`))
      }
      const id = nextId++
      return new Promise<unknown>((resolve, reject) => {
        const entry: PendingRequest = { method, resolve, reject }
        if (timeoutMs !== undefined && timeoutMs > 0) {
          entry.timer = setTimeout(() => {
            pending.delete(id)
            reject(new Error(`${method} timed out after ${timeoutMs}ms`))
          }, timeoutMs)
        }
        pending.set(id, entry)
        writeJson({
          jsonrpc: '2.0',
          id,
          method,
          ...(params !== undefined ? { params } : {}),
        })
      })
    },

    notify(method: string, params?: unknown): void {
      writeJson({
        jsonrpc: '2.0',
        method,
        ...(params !== undefined ? { params } : {}),
      })
    },

    stderrTail(): string {
      return stderr.tail()
    },

    waitForExit() {
      return exitPromise
    },

    async close(): Promise<void> {
      try {
        child.stdin?.end()
      } catch {
        // Ignore stdin close error.
      }
      if (!exited) {
        terminate()
        child.stdout?.destroy()
        child.stderr?.destroy()
        await exitPromise
      }
      await waitWithTimeout(stderr.done, STDERR_FLUSH_WAIT_MS)
      clearKillTimer()
    },
  }
}
