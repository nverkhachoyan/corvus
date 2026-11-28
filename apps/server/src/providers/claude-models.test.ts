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
    supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    supportsFastMode: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    fastMode: true,
  },
  {
    value: 'opus',
    resolvedModel: 'claude-opus-5-5',
    displayName: 'Opus 5.5',
    supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    supportsFastMode: true,
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    fastMode: true,
  },
  {
    value: 'sonnet',
    resolvedModel: 'claude-sonnet-5-5',
    displayName: 'Sonnet 5.5',
    supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  },
  { value: 'claude-opus-4-8', resolvedModel: 'claude-opus-4-8', displayName: 'Opus 4.8' },
]

/** A fake `claude` that answers the initialize request (or misbehaves) and logs each start. */
async function fakeClaude(
  behavior: 'reply' | 'silent' | 'fail',
  fastModeDisabledReason?: string | null,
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
      response: {
        models: MODELS,
        ...(fastModeDisabledReason ? { fast_mode_disabled_reason: fastModeDisabledReason } : {}),
        account: { email: 'secret@example.com' },
      },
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
    const result = await probeClaudeModels({ bin, workDir })
    expect(result?.models.map((m) => m.value)).toEqual([
      'default',
      'opus',
      'sonnet',
      'claude-opus-4-8',
    ])
    expect(result?.models[0]?.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
    expect(result?.models[0]?.fastMode).toBe(true)
    expect(result?.models[2]?.fastMode).toBeUndefined()
    expect(result?.fastModeReason).toBeNull()
    expect(JSON.stringify(result)).not.toContain('secret@example.com')
  })

  it('reads fast_mode_disabled_reason from the handshake', async () => {
    const { bin } = await fakeClaude('reply', 'not_first_party')
    const workDir = await mkdtemp(join(tmpdir(), 'corvus-probe-'))
    dirs.push(workDir)
    const result = await probeClaudeModels({ bin, workDir })
    expect(result?.fastModeReason).toBe('not_first_party')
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
  it('keeps aliases, labels Default with what it resolves to, copies efforts and fastMode, drops pinned versions', () => {
    expect(toModelOptions(MODELS)).toEqual([
      {
        id: 'default',
        label: 'Default · Opus 5.5',
        note: 'Opus 5.5 · Best for everyday, complex tasks',
        resolved: 'claude-opus-5-5',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        fastMode: true,
      },
      {
        id: 'opus',
        label: 'Opus 5.5',
        resolved: 'claude-opus-5-5',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        fastMode: true,
      },
      {
        id: 'sonnet',
        label: 'Sonnet 5.5',
        resolved: 'claude-sonnet-5-5',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      },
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
    const { listModels, fastModeUnavailable } = cachedModels(
      async () => {
        probes++
        return { models: MODELS, fastModeReason: 'disabled_by_env' }
      },
      [],
      () => t,
    )
    const [a, b, reason] = await Promise.all([listModels(), listModels(), fastModeUnavailable()])
    expect(a).toBe(b)
    expect(reason).toBe('Fast mode is disabled by an environment setting')
    expect(probes).toBe(1)
    t += 9 * 60_000
    await listModels()
    expect(probes).toBe(1)
    t += 2 * 60_000
    await listModels()
    expect(probes).toBe(2)
  })

  it('maps various fast mode reasons and handles raw reasons', async () => {
    const checkReason = async (raw: string | null) => {
      const { fastModeUnavailable } = cachedModels(
        async () => ({ models: MODELS, fastModeReason: raw }),
        [],
      )
      return fastModeUnavailable()
    }

    expect(await checkReason('not_first_party')).toBe(
      'Fast mode needs a first-party Anthropic account',
    )
    expect(await checkReason('disabled_by_env')).toBe(
      'Fast mode is disabled by an environment setting',
    )
    expect(await checkReason('model_not_allowed')).toBe(
      "Your organization doesn't allow the fast-mode model",
    )
    expect(await checkReason('network_error')).toBe("Fast mode availability couldn't be checked")
    expect(await checkReason('unknown')).toBe("Fast mode availability couldn't be checked")
    expect(await checkReason('pending')).toBe("Fast mode availability couldn't be checked")
    expect(await checkReason('custom_reason')).toBe('custom_reason')
    expect(await checkReason(null)).toBeNull()
  })

  it('falls back on failure and retries after a minute', async () => {
    let t = 0
    let probes = 0
    const fallback = [{ id: 'default', label: 'Default' }]
    const { listModels, fastModeUnavailable } = cachedModels(
      async () => {
        probes++
        return null
      },
      fallback,
      () => t,
    )
    expect(await listModels()).toBe(fallback)
    expect(await fastModeUnavailable()).toBeNull()
    t += 30_000
    await listModels()
    expect(probes).toBe(1)
    t += 31_000
    await listModels()
    expect(probes).toBe(2)
  })

  it('starts the real fake CLI only once across calls', async () => {
    const { bin, log } = await fakeClaude('reply')
    const workDir = await mkdtemp(join(tmpdir(), 'corvus-probe-'))
    dirs.push(workDir)
    const { listModels, fastModeUnavailable } = cachedModels(
      () => probeClaudeModels({ bin, workDir }),
      [],
    )
    await listModels()
    await fastModeUnavailable()
    expect((await readFile(log, 'utf8')).trim().split('\n')).toHaveLength(1)
  })
})
