import { type ChildProcess, execFile } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import type { ChatHistoryMessage, Detection, ModelOption } from './types.ts'

export const DETECT_TIMEOUT_MS = 5_000
export const SIGKILL_GRACE_MS = 3_000
export const STDERR_FLUSH_WAIT_MS = 100
export const MAX_STDERR_LINES = 200
export const STDERR_TAIL_LINES = 20
export const MAX_MALFORMED_LINES = 20

const CORVUS_PREFIXES = ['mcp__corvus__', 'mcp_corvus_', 'corvus__', 'corvus.', 'corvus:'] as const

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function getErrnoCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = error.code
    return typeof code === 'string' ? code : undefined
  }
  return undefined
}

export function stripCorvusPrefix(name: string): string {
  for (const prefix of CORVUS_PREFIXES) {
    if (name.startsWith(prefix)) {
      return name.slice(prefix.length)
    }
  }
  return name
}

export function hasCorvusPrefix(name: string): boolean {
  return CORVUS_PREFIXES.some((prefix) => name.startsWith(prefix))
}

export function extractTextOutput(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const parts: string[] = []
    for (const item of content) {
      if (typeof item === 'string') {
        parts.push(item)
      } else if (isRecord(item)) {
        if (item.type === 'text' && typeof item.text === 'string') {
          parts.push(item.text)
        } else if (item.type === 'content' && isRecord(item.content)) {
          const nested = extractTextOutput(item.content)
          if (nested.length > 0) parts.push(nested)
        } else if (typeof item.text === 'string') {
          parts.push(item.text)
        }
      }
    }
    return parts.join('\n')
  }
  if (isRecord(content)) {
    if (content.type === 'text' && typeof content.text === 'string') {
      return content.text
    }
    if (content.type === 'MCP' && isRecord(content.output)) {
      if (typeof content.output.OkayOutput === 'string') return content.output.OkayOutput
      if (typeof content.output.Error === 'string') return content.output.Error
    }
    if (typeof content.text === 'string') return content.text
    if (Array.isArray(content.content)) return extractTextOutput(content.content)
  }
  if (content === null || content === undefined) return ''
  return JSON.stringify(content)
}

export function formatPromptWithHistory(
  prompt: string,
  history: readonly ChatHistoryMessage[],
): string {
  if (history.length === 0) return prompt
  const transcript = history
    .map((msg) => `${msg.role === 'user' ? 'User' : 'Assistant'}:\n${msg.content}`)
    .join('\n\n')
  return `Earlier conversation in this thread:\n\n${transcript}\n\nCurrent user message:\n${prompt}`
}

export function formatPromptWithSystemAndHistory(
  system: string,
  prompt: string,
  history: readonly ChatHistoryMessage[],
  includeHistory: boolean,
): string {
  const userPart = includeHistory ? formatPromptWithHistory(prompt, history) : prompt
  const trimmedSystem = system.trim()
  if (trimmedSystem.length === 0) return userPart
  return `System instructions (follow strictly):\n${trimmedSystem}\n\n---\n\n${userPart}`
}

export function killProcessGroup(pid: number | undefined, signal: NodeJS.Signals): void {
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

export function waitWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolveWait) => {
    const timer = setTimeout(resolveWait, timeoutMs)
    promise.finally(() => {
      clearTimeout(timer)
      resolveWait()
    })
  })
}

export function execCliVersion(
  bin: string,
  label: string,
  args: readonly string[] = ['--version'],
  timeoutMs: number = DETECT_TIMEOUT_MS,
): Promise<Detection> {
  return new Promise<Detection>((resolveDetection) => {
    execFile(bin, [...args], { timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error) {
        if (getErrnoCode(error) === 'ENOENT') {
          const cliLabel = label.endsWith('CLI') ? label : `${label} CLI`
          resolveDetection({
            available: false,
            detail: `${cliLabel} ('${bin}') not found in PATH`,
          })
          return
        }
        const stderrText = stderr.trim()
        resolveDetection({
          available: false,
          detail: stderrText
            ? `Failed to run '${bin} ${args.join(' ')}': ${stderrText}`
            : `Failed to run '${bin} ${args.join(' ')}': ${error.message}`,
        })
        return
      }
      const raw = stdout.trim() || stderr.trim()
      const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() || 'available'
      resolveDetection({ available: true, detail: firstLine })
    })
  })
}

export type StderrCollector = {
  readonly lines: string[]
  readonly done: Promise<void>
  tail: (count?: number) => string
}

export function collectStderr(child: ChildProcess): StderrCollector {
  const lines: string[] = []
  let pending = ''
  const decoder = new StringDecoder('utf8')
  const done = new Promise<void>((resolveStderr) => {
    if (!child.stderr) {
      resolveStderr()
      return
    }
    child.stderr.on('data', (chunk: Buffer | string) => {
      pending += typeof chunk === 'string' ? chunk : decoder.write(chunk)
      const parts = pending.split(/\r?\n/)
      pending = parts.pop() ?? ''
      for (const line of parts) {
        lines.push(line)
        if (lines.length > MAX_STDERR_LINES) {
          lines.shift()
        }
      }
    })
    child.stderr.once('end', () => {
      pending += decoder.end()
      if (pending.length > 0) {
        lines.push(pending)
        if (lines.length > MAX_STDERR_LINES) {
          lines.shift()
        }
        pending = ''
      }
      resolveStderr()
    })
    child.stderr.once('close', () => resolveStderr())
    child.stderr.once('error', () => resolveStderr())
  })

  return {
    lines,
    done,
    tail(count: number = STDERR_TAIL_LINES): string {
      return lines
        .filter((line) => line.trim().length > 0)
        .slice(-count)
        .join('\n')
    },
  }
}

/** Caches a model probe: successes for 10 minutes, fallbacks for 1, one probe in flight. */
export function cachedModelList(
  probe: () => Promise<readonly ModelOption[] | null>,
  fallback: readonly ModelOption[],
  now: () => number = Date.now,
): (opts?: { probe?: boolean }) => Promise<readonly ModelOption[]> {
  let cached: { options: readonly ModelOption[]; expires: number } | null = null
  let inFlight: Promise<readonly ModelOption[]> | null = null

  return (opts?: { probe?: boolean }): Promise<readonly ModelOption[]> => {
    if (opts?.probe === false) {
      if (cached && cached.expires > now()) {
        return Promise.resolve(cached.options)
      }
      return Promise.resolve(fallback)
    }
    if (cached && cached.expires > now()) {
      return Promise.resolve(cached.options)
    }
    inFlight ??= probe()
      .catch(() => null)
      .then((probed) => {
        const options = probed && probed.length > 0 ? probed : fallback
        cached = { options, expires: now() + (probed && probed.length > 0 ? 10 : 1) * 60_000 }
        return options
      })
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }
}

export type AsyncEventQueue<T> = {
  push(item: T): void
  finish(): void
  [Symbol.asyncIterator](): AsyncIterator<T>
}

export function createEventQueue<T>(): AsyncEventQueue<T> {
  const items: T[] = []
  let done = false
  let waiter: ((result: IteratorResult<T>) => void) | null = null

  return {
    push(item: T): void {
      if (done) return
      if (waiter) {
        const resolve = waiter
        waiter = null
        resolve({ value: item, done: false })
      } else {
        items.push(item)
      }
    },

    finish(): void {
      if (done) return
      done = true
      if (waiter) {
        const resolve = waiter
        waiter = null
        resolve({ value: undefined, done: true })
      }
    },

    [Symbol.asyncIterator](): AsyncIterator<T> {
      return {
        next(): Promise<IteratorResult<T>> {
          if (items.length > 0) {
            const value = items.shift() as T
            return Promise.resolve({ value, done: false })
          }
          if (done) {
            return Promise.resolve({ value: undefined, done: true })
          }
          return new Promise<IteratorResult<T>>((resolve) => {
            waiter = resolve
          })
        },
      }
    },
  }
}
