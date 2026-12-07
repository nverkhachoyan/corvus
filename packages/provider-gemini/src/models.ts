import type { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import {
  parseAcpConfigOptions,
  parseAcpModelState,
  parseAcpModelsFromConfigOptions,
} from '@corvus/provider-acp/models'
import { createCorvusAcpServerRequestHandler } from '@corvus/provider-acp/permissions'
import { createJsonRpcClient } from '@corvus/provider-core/jsonrpc'
import { isRecord } from '@corvus/provider-core/process'
import type { ModelOption } from '@corvus/provider-core/types'

const PROBE_TIMEOUT_MS = 12_000

export const ANTIGRAVITY_SPAWN_ARGS = ['acp'] as const

export const GEMINI_MODELS: readonly ModelOption[] = [
  { id: 'default', label: 'Default', note: 'Your Antigravity setting' },
  { id: 'auto', label: 'Auto', note: 'Antigravity automatic model routing' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', note: 'Most capable reasoning model' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', note: 'Fast and balanced' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', note: 'Fastest' },
]

export async function probeGeminiModels(opts: {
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
    args: [...ANTIGRAVITY_SPAWN_ARGS],
    cwd: opts.workDir,
    spawnFn: opts.spawnFn,
    onServerRequest: createCorvusAcpServerRequestHandler('corvus'),
  })
  try {
    const timeout = opts.timeoutMs ?? PROBE_TIMEOUT_MS
    const init = await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'corvus', version: '0.1.0' },
      },
      timeout,
    )
    if (isRecord(init) && isRecord(init._meta)) {
      const fromInit = parseAcpModelState(init._meta.modelState, 'Your Antigravity setting')
      if (fromInit) return fromInit
    }
    const session = await client.request(
      'session/new',
      { cwd: opts.workDir, mcpServers: [] },
      timeout,
    )
    if (isRecord(session)) {
      const fromSession = parseAcpModelState(session.models, 'Your Antigravity setting')
      if (fromSession) {
        const hasAnyEfforts = fromSession.some((m) => m.efforts && m.efforts.length > 0)
        if (!hasAnyEfforts) {
          const effortConfig = parseAcpConfigOptions(session).find(
            (c) => c.category === 'thought_level' || c.id === 'thought_level' || c.id === 'effort',
          )
          if (effortConfig && effortConfig.options.length > 0) {
            const efforts = effortConfig.options.map((o) => o.value)
            return fromSession.map((m) => ({ ...m, efforts: [...efforts] }))
          }
        }
        return fromSession
      }
      const fromConfig = parseAcpModelsFromConfigOptions(session, 'Your Antigravity setting')
      if (fromConfig) return fromConfig
    }
    return null
  } catch {
    return null
  } finally {
    await client.close()
  }
}

export function extractGeminiSessionModel(
  sessionResult: unknown,
  requestedModel: string | undefined,
): string | undefined {
  if (isRecord(sessionResult) && isRecord(sessionResult.models)) {
    const id = sessionResult.models.currentModelId
    if (typeof id === 'string' && id.length > 0) return id
  }
  const modelConfig = parseAcpConfigOptions(sessionResult).find(
    (c) => c.category === 'model' || c.id === 'model',
  )
  if (modelConfig?.currentValue) return modelConfig.currentValue
  if (requestedModel && requestedModel !== 'default') return requestedModel
  return undefined
}
