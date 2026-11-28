import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  cachedModels,
  parseControlResponse,
  probeClaudeModels,
  toModelOptions,
} from './claude-models.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true })
})

const MODELS = [
  {
    value: 'default',
    resolvedModel: 'claude-opus-5-5',
    displayName: 'Default (recommended)',
    description: 'Opus 5.5 · Best for everyday, complex tasks',
  },
  { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5' },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5' },
  { value: 'claude-opus-4-8', resolvedModel: 'claude-opus-4-8', displayName: 'Opus 4.8' },
]

/** A fake `claude` that answers the initialize request (or misbehaves) and logs each start. */
async function fakeClaude(
  behavior: 'reply' | 'silent' | 'fail',
): Promise<{ bin: string; log: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'corvus-fake-claude-'))
  dirs.push(dir)
  const log = join(dir, 'starts.log')
  const bin = join(dir, 'claude')
  const reply = {
    type: 'control_response',
    response: {
      subtype: 'success',
      request_id: 'REQ',
      response: { models: MODELS, account: { email: 'secret@example.com' } },
    },
  }
  await writeFile(
    bin,
    `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(log)}, 'start\\n')
const behavior = ${JSON.stringify(behavior)}
if (behavior === 'fail') process.exit(1)
let buf = ''
process.stdin.on('data', (d) => {
  buf += d
  if (behavior === 'reply' && buf.includes('\\n')) {
    const id = JSON.parse(buf.split('\\n')[0]).request_id
    const reply = ${JSON.stringify(JSON.stringify(reply))}.replace('REQ', id)
    process.stdout.write('{"type":"system","subtype":"noise"}\\n' + reply + '\\n')
  }
})
setInterval(() => {}, 1000)
`,
  )
  await chmod(bin, 0o755)
  return { bin, log }
}

describe('probeClaudeModels', () => {
  it('reads models from the handshake and never exposes the account', async () => {
    const { bin } = await fakeClaude('reply')
    const workDir = await mkdtemp(join(tmpdir(), 'corvus-probe-'))
    dirs.push(workDir)
    const models = await probeClaudeModels({ bin, workDir })
    expect(models?.map((m) => m.value)).toEqual(['default', 'opus', 'sonnet', 'claude-opus-4-8'])
    expect(JSON.stringify(models)).not.toContain('secret@example.com')
  })

  it('returns null on timeout or exit', async () => {
    const workDir = await mkdtemp(join(tmpdir(), 'corvus-probe-'))
    dirs.push(workDir)
    const silent = await fakeClaude('silent')
    expect(await probeClaudeModels({ bin: silent.bin, workDir, timeoutMs: 300 })).toBeNull()
    const failing = await fakeClaude('fail')
    expect(await probeClaudeModels({ bin: failing.bin, workDir })).toBeNull()
    expect(await probeClaudeModels({ bin: join(workDir, 'missing'), workDir })).toBeNull()
  })
})

describe('parseControlResponse', () => {
  it('ignores other lines and rejects malformed payloads', () => {
    expect(parseControlResponse('not json', 'r')).toBeUndefined()
    expect(parseControlResponse('{"type":"system"}', 'r')).toBeUndefined()
    const other = { type: 'control_response', response: { request_id: 'x', response: {} } }
    expect(parseControlResponse(JSON.stringify(other), 'r')).toBeUndefined()
    const bad = { type: 'control_response', response: { request_id: 'r', response: {} } }
    expect(parseControlResponse(JSON.stringify(bad), 'r')).toBeNull()
  })
})

describe('toModelOptions', () => {
  it('keeps aliases, labels Default with what it resolves to, drops pinned versions', () => {
    expect(toModelOptions(MODELS)).toEqual([
      {
        id: 'default',
        label: 'Default · Opus 5.5',
        note: 'Opus 5.5 · Best for everyday, complex tasks',
        resolved: 'claude-opus-5-5',
      },
      { id: 'opus', label: 'Opus 5.5', resolved: 'claude-opus-5-5' },
      { id: 'sonnet', label: 'Sonnet 5.5', resolved: 'claude-sonnet-5-5' },
    ])
  })

  it('adds a plain Default when the CLI lists none', () => {
    const sonnetOnly = MODELS.filter((m) => m.value === 'sonnet')
    expect(toModelOptions(sonnetOnly)[0]?.id).toBe('default')
  })
})

describe('cachedModels', () => {
  it('probes once for concurrent callers and caches successes for 10 minutes', async () => {
    let t = 0
    let probes = 0
    const list = cachedModels(
      async () => {
        probes++
        return MODELS
      },
      [],
      () => t,
    )
    const [a, b] = await Promise.all([list(), list()])
    expect(a).toBe(b)
    expect(probes).toBe(1)
    t += 9 * 60_000
    await list()
    expect(probes).toBe(1)
    t += 2 * 60_000
    await list()
    expect(probes).toBe(2)
  })

  it('falls back on failure and retries after a minute', async () => {
    let t = 0
    let probes = 0
    const fallback = [{ id: 'default', label: 'Default' }]
    const list = cachedModels(
      async () => {
        probes++
        return null
      },
      fallback,
      () => t,
    )
    expect(await list()).toBe(fallback)
    t += 30_000
    await list()
    expect(probes).toBe(1)
    t += 31_000
    await list()
    expect(probes).toBe(2)
  })

  it('starts the real fake CLI only once across calls', async () => {
    const { bin, log } = await fakeClaude('reply')
    const workDir = await mkdtemp(join(tmpdir(), 'corvus-probe-'))
    dirs.push(workDir)
    const list = cachedModels(() => probeClaudeModels({ bin, workDir }), [])
    await list()
    await list()
    expect((await readFile(log, 'utf8')).trim().split('\n')).toHaveLength(1)
  })
})
