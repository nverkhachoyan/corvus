import type { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { parseAcpModelState } from '@corvus/provider-acp/models'
import { createCorvusAcpServerRequestHandler } from '@corvus/provider-acp/permissions'
import { createJsonRpcClient } from '@corvus/provider-core/jsonrpc'
import { isRecord } from '@corvus/provider-core/process'
import type { ModelOption } from '@corvus/provider-core/types'

const PROBE_TIMEOUT_MS = 12_000

export const GROK_MODELS: readonly ModelOption[] = [
  {
    id: 'default',
    label: 'Default',
    note: 'Your Grok CLI setting',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.7',
    label: 'Grok 4.7',
    note: 'Latest frontier model',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.7-build-fast',
    label: 'Grok 4.7 Fast',
    note: 'Fast variant',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.6',
    label: 'Grok 4.6',
    efforts: ['low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'grok-4.5',
    label: 'Grok 4.5',
    efforts: ['low', 'medium', 'high'],
  },
]

export async function probeGrokModels(opts: {
  bin: string
  workDir: string
  spawnFn?: typeof spawn
  timeoutMs?: number
}): Promise<readonly ModelOption[] | null> {
  try {
    await mkdir(opts.workDir, { recursive: true })
  } catch {
    return null
  }
  const client = createJsonRpcClient({
    bin: opts.bin,
    args: ['--no-memory', '--no-subagents', 'agent', '--no-leader', 'stdio'],
    cwd: opts.workDir,
    spawnFn: opts.spawnFn,
    onServerRequest: createCorvusAcpServerRequestHandler('corvus'),
  })
  try {
    const init = await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'corvus', version: '0.1.0' },
        _meta: { clientType: 'extension' },
      },
      opts.timeoutMs ?? PROBE_TIMEOUT_MS,
    )
    if (isRecord(init) && isRecord(init._meta)) {
      const parsed = parseAcpModelState(init._meta.modelState, 'Your Grok CLI setting')
      if (parsed) return parsed
    }
    return null
  } catch {
    return null
  } finally {
    await client.close()
  }
}
