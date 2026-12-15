import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNotebook } from '../notebooks/notebooks.ts'
import { openMemoryDb } from '../store/db.ts'
import { type CliIo, resolveNotebook } from './args.ts'

const mockRunServe = vi.fn<(...args: unknown[]) => Promise<void>>()
const mockRunMcpStdio = vi.fn<(...args: unknown[]) => Promise<void>>()

vi.mock('../http/serve.ts', () => ({
  runServe: (...args: unknown[]) => mockRunServe(...args),
}))

vi.mock('../mcp/server.ts', () => ({
  runMcpStdio: (...args: unknown[]) => mockRunMcpStdio(...args),
}))

import { runMcp } from './mcp.ts'
import { runServeCommand } from './serve.ts'

const ENV_KEYS = [
  'CORVUS_PORT',
  'CORVUS_DATA_DIR',
  'CORVUS_NOTEBOOK',
  'CORVUS_NOTEBOOK_ID',
  'CORVUS_THREAD_ID',
  'CORVUS_MODEL',
  'CORVUS_VIEWER',
  'CORVUS_TURN_STARTED_AT',
  'CORVUS_TIME_ZONE',
  'CORVUS_MCP_READONLY',
] as const

const savedEnv = new Map<string, string | undefined>()

function createIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = []
  const err: string[] = []
  const io: CliIo = {
    out: (line: string) => out.push(line),
    err: (line: string) => err.push(line),
  }
  return { io, out, err }
}

beforeEach(() => {
  mockRunServe.mockReset().mockResolvedValue(undefined)
  mockRunMcpStdio.mockReset().mockResolvedValue(undefined)
  savedEnv.clear()
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key])
    delete process.env[key]
  }
})

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('runServeCommand', () => {
  it('defaults to 127.0.0.1 with web enabled and passes --port and --no-web through', async () => {
    const db = openMemoryDb()
    const { io, err } = createIo()
    const code = await runServeCommand(['--port', '4399', '--no-web'], db, {
      ...io,
      dataDir: '/tmp/corvus-test-data',
    })
    expect(code).toBe(0)
    expect(err).toEqual([])
    expect(mockRunServe).toHaveBeenCalledTimes(1)
    expect(mockRunServe.mock.calls[0]?.[1]).toMatchObject({
      dataDir: '/tmp/corvus-test-data',
      host: '127.0.0.1',
      port: 4399,
      web: false,
    })
  })

  it('does not warn for loopback hosts and warns for non-loopback hosts', async () => {
    const db = openMemoryDb()

    for (const host of ['127.0.0.1', '127.0.1.1', 'localhost', '::1']) {
      const { io, err } = createIo()
      expect(await runServeCommand(['--host', host], db, { ...io, dataDir: '/tmp/d' })).toBe(0)
      expect(err).toEqual([])
    }

    for (const host of ['0.0.0.0', '192.168.1.5']) {
      const { io, err } = createIo()
      expect(await runServeCommand(['--host', host], db, { ...io, dataDir: '/tmp/d' })).toBe(0)
      expect(err).toEqual([
        `Warning: binding to non-loopback host "${host}" without authentication`,
      ])
    }
  })

  it('rejects bad flags, positionals, and invalid ports before calling runServe', async () => {
    const db = openMemoryDb()

    const pos = createIo()
    expect(await runServeCommand(['extra'], db, pos.io)).toBe(2)
    expect(pos.err).toEqual(['Usage: corvus serve [--port <n>] [--host <h>] [--no-web]'])

    const badPort = createIo()
    expect(await runServeCommand(['--port', '70000'], db, badPort.io)).toBe(2)
    expect(badPort.err).toEqual(['Port must be from 1 to 65535, got 70000'])

    expect(mockRunServe).not.toHaveBeenCalled()
  })

  it('exits 1 when runServe throws', async () => {
    mockRunServe.mockRejectedValueOnce(new Error('Port 4321 is already in use'))
    const db = openMemoryDb()
    const { io, err } = createIo()
    expect(await runServeCommand([], db, { ...io, dataDir: '/tmp/d' })).toBe(1)
    expect(err).toEqual(['Port 4321 is already in use'])
  })

  it('stops runServe when the CLI signal aborts', async () => {
    mockRunServe.mockImplementationOnce(async (_db, opts) => {
      const { signal } = opts as { signal: AbortSignal }
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
    })
    const stop = new AbortController()
    const { io } = createIo()
    const serving = runServeCommand([], openMemoryDb(), {
      ...io,
      dataDir: '/tmp/d',
      signal: stop.signal,
    })
    stop.abort()
    expect(await serving).toBe(0)
  })

  it('keeps serving after a stray rejection and exits 1 through shutdown on a crash', async () => {
    const events = new EventEmitter()
    const crashes = Object.assign(events, { exit: vi.fn<(code: number) => void>() })
    let stopped = false
    mockRunServe.mockImplementationOnce(async (_db, opts) => {
      const { signal } = opts as { signal: AbortSignal }
      crashes.emit('unhandledRejection', new Error('detached job failed'))
      expect(signal.aborted).toBe(false)
      crashes.emit('uncaughtException', new Error('handler blew up'))
      expect(signal.aborted).toBe(true)
      stopped = true
    })
    const { io, err } = createIo()

    expect(await runServeCommand([], openMemoryDb(), { ...io, dataDir: '/tmp/d', crashes })).toBe(1)

    expect(stopped).toBe(true)
    expect(err.map((line) => line.split('\n')[0])).toEqual([
      'corvus: a background task failed (a bug; the server keeps running): Error: detached job failed',
      'corvus: unexpected error, stopping the server: Error: handler blew up',
    ])
    expect(events.listenerCount('unhandledRejection')).toBe(0)
    expect(events.listenerCount('uncaughtException')).toBe(0)
  })
})

describe('runMcp', () => {
  it('rejects extra arguments', async () => {
    const db = openMemoryDb()
    const { io, err } = createIo()
    const code = await runMcp(['extra'], db, io, () => 'default')
    expect(code).toBe(2)
    expect(err).toEqual(['Usage: corvus mcp'])
    expect(mockRunMcpStdio).not.toHaveBeenCalled()
  })

  it('reads per-turn env lazily and writes nothing to stdout', async () => {
    const db = openMemoryDb()
    createNotebook(db, { id: 'nb2', name: 'Second' })
    process.env.CORVUS_NOTEBOOK = 'default'
    process.env.CORVUS_NOTEBOOK_ID = 'nb2'
    process.env.CORVUS_THREAD_ID = 'th-1'
    process.env.CORVUS_MODEL = 'claude-opus'
    process.env.CORVUS_VIEWER = 'web'
    process.env.CORVUS_TURN_STARTED_AT = '2026-12-06T00:00:00Z'
    process.env.CORVUS_TIME_ZONE = 'America/Los_Angeles'
    process.env.CORVUS_MCP_READONLY = '1'

    const { io, out, err } = createIo()
    const notebook = (...preferred: (string | undefined)[]) =>
      resolveNotebook(db, undefined, ...preferred, process.env.CORVUS_NOTEBOOK)

    const code = await runMcp([], db, io, notebook)
    expect(code).toBe(0)
    expect(out).toEqual([])
    expect(err).toEqual([])
    expect(mockRunMcpStdio).toHaveBeenCalledWith(db, {
      notebookId: 'nb2',
      signal: undefined,
      origin: {
        threadId: 'th-1',
        model: 'claude-opus',
        viewer: 'web',
        turnStartedAt: '2026-12-06T00:00:00Z',
        timeZone: 'America/Los_Angeles',
      },
      readOnly: true,
    })
  })
})
