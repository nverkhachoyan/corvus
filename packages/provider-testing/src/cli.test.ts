import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createJsonRpcClient } from '@corvus/provider-core/jsonrpc'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { writeFakeJsonRpcCli, writeFakeNdjsonCli } from './cli.ts'
import { readArgv, readPrompt } from './process.ts'

const execFileAsync = promisify(execFile)

describe('fake CLI script helpers', () => {
  it('writes an NDJSON CLI that supports --version, records argv/stdin, and emits lines', async () => {
    const dir = await tempDir('corvus-pt-ndjson-')
    const argvFile = join(dir, 'argv.json')
    const bin = await writeFakeNdjsonCli(dir, 'fake-ndjson', {
      version: '2.0.0',
      argvFile,
      lines: [{ type: 'text', text: 'hi' }, { type: 'done' }],
    })

    const ver = await execFileAsync(bin, ['--version'], { encoding: 'utf8' })
    expect(ver.stdout.trim()).toBe('2.0.0')

    const child = execFile(bin, ['--flag', 'abc'], { encoding: 'utf8' })
    child.stdin?.end('stdin payload')
    const stdout = await new Promise<string>((resolve, reject) => {
      let out = ''
      child.stdout?.on('data', (chunk: string) => {
        out += chunk
      })
      child.on('error', reject)
      child.on('close', () => resolve(out))
    })

    expect(await readArgv(argvFile)).toEqual(['--flag', 'abc'])
    expect(await readPrompt(argvFile)).toBe('stdin payload')
    expect(
      stdout
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l)),
    ).toEqual([{ type: 'text', text: 'hi' }, { type: 'done' }])
  })

  it('writes a JSON-RPC CLI that replies to methods, emits notifications, and saves trace', async () => {
    const dir = await tempDir('corvus-pt-rpc-')
    const traceFile = join(dir, 'trace.json')
    const bin = await writeFakeJsonRpcCli(dir, 'fake-rpc', {
      traceFile,
      methods: {
        ping: {
          notifications: [{ method: 'note', params: { step: 1 } }],
          result: { ok: true },
          afterNotifications: [{ method: 'note', params: { step: 2 } }],
        },
        fail: {
          error: { code: -32001, message: 'boom' },
        },
      },
    })

    const notes: unknown[] = []
    const client = createJsonRpcClient({
      bin,
      args: ['serve'],
      cwd: dir,
      onNotification: (method, params) => notes.push({ method, params }),
    })

    try {
      expect(await client.request('ping', { x: 1 })).toEqual({ ok: true })
      await expect(client.request('fail')).rejects.toThrow('boom')
    } finally {
      await client.close()
    }

    expect(notes).toEqual([
      { method: 'note', params: { step: 1 } },
      { method: 'note', params: { step: 2 } },
    ])
    const trace = JSON.parse(await readFile(traceFile, 'utf8')) as {
      argv: string[]
      requests: { method: string; params: unknown }[]
    }
    expect(trace.argv).toEqual(['serve'])
    expect(trace.requests).toEqual([
      { method: 'ping', params: { x: 1 } },
      { method: 'fail', params: undefined },
    ])
  })
})
