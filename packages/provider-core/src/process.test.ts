import { spawn } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import {
  cachedModelList,
  collectStderr,
  createEventQueue,
  execCliVersion,
  extractTextOutput,
  formatPromptWithHistory,
  formatPromptWithSystemAndHistory,
  getErrnoCode,
  isRecord,
  killProcessGroup,
  stripCorvusPrefix,
  waitWithTimeout,
} from './process.ts'
import type { ModelOption } from './types.ts'

describe('isRecord', () => {
  it('accepts plain objects and rejects primitives, null, and arrays', () => {
    expect(isRecord({})).toBe(true)
    expect(isRecord({ a: 1 })).toBe(true)
    expect(isRecord(null)).toBe(false)
    expect(isRecord(undefined)).toBe(false)
    expect(isRecord([])).toBe(false)
    expect(isRecord('str')).toBe(false)
    expect(isRecord(42)).toBe(false)
  })
})

describe('getErrnoCode', () => {
  it('returns string errno codes and undefined otherwise', () => {
    expect(getErrnoCode(Object.assign(new Error('nope'), { code: 'ENOENT' }))).toBe('ENOENT')
    expect(getErrnoCode({ code: 'EACCES' })).toBe('EACCES')
    expect(getErrnoCode({ code: 123 })).toBeUndefined()
    expect(getErrnoCode(new Error('plain'))).toBeUndefined()
    expect(getErrnoCode(null)).toBeUndefined()
    expect(getErrnoCode('ENOENT')).toBeUndefined()
  })
})

describe('stripCorvusPrefix', () => {
  it('strips all supported Corvus MCP tool prefixes', () => {
    expect(stripCorvusPrefix('mcp__corvus__read')).toBe('read')
    expect(stripCorvusPrefix('mcp_corvus_search')).toBe('search')
    expect(stripCorvusPrefix('corvus__list')).toBe('list')
    expect(stripCorvusPrefix('corvus.sources')).toBe('sources')
    expect(stripCorvusPrefix('corvus:read')).toBe('read')
    expect(stripCorvusPrefix('other_tool')).toBe('other_tool')
  })
})

describe('extractTextOutput', () => {
  it('extracts text across string, array, MCP, and fallback shapes', () => {
    expect(extractTextOutput('hello')).toBe('hello')
    expect(extractTextOutput(null)).toBe('')
    expect(extractTextOutput(undefined)).toBe('')
    expect(extractTextOutput(42)).toBe('42')

    expect(
      extractTextOutput([
        'raw',
        { type: 'text', text: 'first' },
        { type: 'content', content: { type: 'text', text: 'nested' } },
        { type: 'content', content: { type: 'text', text: '' } },
        { text: 'plain' },
        { other: true },
      ]),
    ).toBe('raw\nfirst\nnested\nplain')

    expect(extractTextOutput({ type: 'text', text: 'obj' })).toBe('obj')
    expect(extractTextOutput({ type: 'MCP', output: { OkayOutput: 'ok' } })).toBe('ok')
    expect(extractTextOutput({ type: 'MCP', output: { Error: 'bad' } })).toBe('bad')
    expect(extractTextOutput({ text: 'fallback' })).toBe('fallback')
    expect(extractTextOutput({ content: [{ type: 'text', text: 'inner' }] })).toBe('inner')
    expect(extractTextOutput({ foo: 'bar' })).toBe('{"foo":"bar"}')
  })
})

describe('prompt formatting', () => {
  it('returns the prompt unchanged when history is empty', () => {
    expect(formatPromptWithHistory('hi', [])).toBe('hi')
  })

  it('formats conversation transcript before the current prompt', () => {
    expect(
      formatPromptWithHistory('next?', [
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
      ]),
    ).toBe(
      'Earlier conversation in this thread:\n\nUser:\nq1\n\nAssistant:\na1\n\nCurrent user message:\nnext?',
    )
  })

  it('prepends system instructions and optionally includes history', () => {
    const history = [{ role: 'user' as const, content: 'prev' }]
    expect(formatPromptWithSystemAndHistory('   ', 'hi', history, false)).toBe('hi')
    expect(formatPromptWithSystemAndHistory('Be brief.', 'hi', history, false)).toBe(
      'System instructions (follow strictly):\nBe brief.\n\n---\n\nhi',
    )
    expect(formatPromptWithSystemAndHistory('Be brief.', 'hi', history, true)).toBe(
      'System instructions (follow strictly):\nBe brief.\n\n---\n\nEarlier conversation in this thread:\n\nUser:\nprev\n\nCurrent user message:\nhi',
    )
  })
})

describe('waitWithTimeout', () => {
  it('resolves when the promise settles before the timeout', async () => {
    let settled = false
    const p = new Promise<void>((resolve) => {
      setTimeout(() => {
        settled = true
        resolve()
      }, 5)
    })
    await waitWithTimeout(p, 500)
    expect(settled).toBe(true)
  })

  it('resolves after the timeout when the promise stays pending', async () => {
    const never = new Promise<void>(() => {})
    const start = Date.now()
    await waitWithTimeout(never, 20)
    expect(Date.now() - start).toBeGreaterThanOrEqual(10)
  })

  it('resolves without an unhandled rejection when the promise rejects', async () => {
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => unhandled.push(reason)
    const vitestListeners = process.listeners('unhandledRejection')
    process.removeAllListeners('unhandledRejection')
    process.on('unhandledRejection', onUnhandled)
    try {
      const failed = Promise.reject(new Error('stream broke'))
      failed.catch(() => {})
      await waitWithTimeout(failed, 500)
      await new Promise((resolve) => setImmediate(resolve))
    } finally {
      process.off('unhandledRejection', onUnhandled)
      for (const listener of vitestListeners) process.on('unhandledRejection', listener)
    }
    expect(unhandled).toEqual([])
  })
})

describe('killProcessGroup', () => {
  it('no-ops on undefined pid and terminates a detached child process', async () => {
    expect(() => killProcessGroup(undefined, 'SIGTERM')).not.toThrow()

    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      detached: true,
      stdio: 'ignore',
    })
    const exited = new Promise<void>((resolve) => {
      child.once('exit', () => resolve())
    })
    killProcessGroup(child.pid, 'SIGTERM')
    await exited

    expect(() => killProcessGroup(child.pid, 'SIGKILL')).not.toThrow()
  })
})

describe('execCliVersion', () => {
  it('detects version output from stdout, stderr fallback, and empty output', async () => {
    const fromStdout = await execCliVersion(process.execPath, 'Node', [
      '-e',
      'console.log("v1.2.3\\nsecond line")',
    ])
    expect(fromStdout).toEqual({ available: true, detail: 'v1.2.3' })

    const fromStderr = await execCliVersion(process.execPath, 'Node', [
      '-e',
      'console.error("err-ver 9.9")',
    ])
    expect(fromStderr).toEqual({ available: true, detail: 'err-ver 9.9' })

    const empty = await execCliVersion(process.execPath, 'Node', ['-e', ''])
    expect(empty).toEqual({ available: true, detail: 'available' })
  })

  it('reports ENOENT with CLI label suffix normalized', async () => {
    const missing = await execCliVersion('definitely-not-a-real-corvus-bin-xyz', 'Codex')
    expect(missing).toEqual({
      available: false,
      detail: "Codex CLI ('definitely-not-a-real-corvus-bin-xyz') not found in PATH",
    })

    const missingCli = await execCliVersion('definitely-not-a-real-corvus-bin-xyz', 'Grok CLI')
    expect(missingCli).toEqual({
      available: false,
      detail: "Grok CLI ('definitely-not-a-real-corvus-bin-xyz') not found in PATH",
    })
  })

  it('reports stderr or error message on non-zero exit', async () => {
    const withStderr = await execCliVersion(process.execPath, 'Node', [
      '-e',
      'console.error("boom"); process.exit(2)',
    ])
    expect(withStderr.available).toBe(false)
    expect(withStderr.detail).toContain('boom')

    const withoutStderr = await execCliVersion(process.execPath, 'Node', ['-e', 'process.exit(2)'])
    expect(withoutStderr.available).toBe(false)
    expect(withoutStderr.detail).toContain('Failed to run')
  })
})

describe('collectStderr', () => {
  it('resolves immediately when stderr is absent', async () => {
    const collector = collectStderr({ stderr: null })
    await collector.done
    expect(collector.lines).toEqual([])
    expect(collector.tail()).toBe('')
  })

  it('collects split UTF-8 chunks, flushes trailing partial line, caps at 200 lines, and filters blanks in tail', async () => {
    const stream = new PassThrough()
    const collector = collectStderr({ stderr: stream })

    const euro = Buffer.from('€', 'utf8')
    stream.write(Buffer.concat([Buffer.from('first '), euro.subarray(0, 1)]))
    stream.write(Buffer.concat([euro.subarray(1), Buffer.from('\r\n   \nsecond')]))
    stream.end()
    await collector.done

    expect(collector.lines).toEqual(['first €', '   ', 'second'])
    expect(collector.tail()).toBe('first €\nsecond')
    expect(collector.tail(1)).toBe('second')

    const overflow = new PassThrough()
    const capped = collectStderr({ stderr: overflow })
    for (let i = 1; i <= 210; i++) {
      overflow.write(`line-${i}\n`)
    }
    overflow.end()
    await capped.done

    expect(capped.lines).toHaveLength(200)
    expect(capped.lines[0]).toBe('line-11')
    expect(capped.lines[199]).toBe('line-210')
    expect(capped.tail(2)).toBe('line-209\nline-210')
  })
})

describe('cachedModelList', () => {
  const fallback: readonly ModelOption[] = [{ id: 'default', label: 'Default' }]
  const probed: readonly ModelOption[] = [
    { id: 'default', label: 'Default' },
    { id: 'fast', label: 'Fast' },
  ]

  it('caches successes for 10 minutes and deduplicates concurrent probes', async () => {
    let time = 1_000
    let resolveProbe: ((value: readonly ModelOption[] | null) => void) | undefined
    const probe = vi.fn(
      () =>
        new Promise<readonly ModelOption[] | null>((resolve) => {
          resolveProbe = resolve
        }),
    )
    const list = cachedModelList(probe, fallback, () => time)

    expect(await list({ probe: false })).toBe(fallback)
    expect(probe).not.toHaveBeenCalled()

    const first = list()
    const second = list()
    expect(probe).toHaveBeenCalledTimes(1)
    resolveProbe?.(probed)
    expect(await first).toBe(probed)
    expect(await second).toBe(probed)

    time += 9 * 60_000
    expect(await list()).toBe(probed)
    expect(await list({ probe: false })).toBe(probed)
    expect(probe).toHaveBeenCalledTimes(1)

    time += 2 * 60_000
    expect(await list({ probe: false })).toBe(fallback)
    expect(probe).toHaveBeenCalledTimes(1)
  })

  it('caches fallback for 1 minute on null, empty, or rejected probe', async () => {
    let time = 1_000
    const probe = vi
      .fn<() => Promise<readonly ModelOption[] | null>>()
      .mockRejectedValueOnce(new Error('fail'))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce(probed)
    const list = cachedModelList(probe, fallback, () => time)

    expect(await list()).toBe(fallback)
    time += 30_000
    expect(await list()).toBe(fallback)
    expect(probe).toHaveBeenCalledTimes(1)

    time += 31_000
    expect(await list()).toBe(fallback)
    expect(probe).toHaveBeenCalledTimes(2)

    time += 61_000
    expect(await list()).toBe(probed)
    expect(probe).toHaveBeenCalledTimes(3)
  })
})

describe('createEventQueue', () => {
  it('delivers pre-buffered and live-pushed items in order and stops on finish', async () => {
    const queue = createEventQueue<number>()
    queue.push(1)
    queue.push(2)

    const iter = queue[Symbol.asyncIterator]()
    expect(await iter.next()).toEqual({ value: 1, done: false })
    expect(await iter.next()).toEqual({ value: 2, done: false })

    const pending = iter.next()
    queue.push(3)
    expect(await pending).toEqual({ value: 3, done: false })

    const endWait = iter.next()
    queue.finish()
    queue.finish()
    queue.push(4)
    expect(await endWait).toEqual({ value: undefined, done: true })
    expect(await iter.next()).toEqual({ value: undefined, done: true })
  })
})
