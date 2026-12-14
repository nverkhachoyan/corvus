import type { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { createJsonRpcClient } from '@corvus/provider-core/jsonrpc'
import { isRecord } from '@corvus/provider-core/process'
import type { ModelOption } from '@corvus/provider-core/types'
import { readUserMcpServerNames } from './config.ts'
import { buildCodexSpawnArgs } from './protocol.ts'

const PROBE_TIMEOUT_MS = 10_000

export function parseCodexModelList(data: readonly unknown[]): ModelOption[] | null {
  const discovered: ModelOption[] = []
  let defaultEntry: ModelOption | undefined

  for (const item of data) {
    if (!isRecord(item)) continue
    const id =
      typeof item.model === 'string' && item.model.length > 0
        ? item.model
        : typeof item.id === 'string' && item.id.length > 0
          ? item.id
          : undefined
    if (!id) continue
    const label =
      typeof item.displayName === 'string' && item.displayName.trim().length > 0
        ? item.displayName.trim()
        : id
    const option: ModelOption = { id, label }
    if (typeof item.description === 'string' && item.description.trim().length > 0) {
      option.note = item.description.trim()
    }
    if (Array.isArray(item.supportedReasoningEfforts)) {
      const efforts: string[] = []
      for (const eff of item.supportedReasoningEfforts) {
        if (
          isRecord(eff) &&
          typeof eff.reasoningEffort === 'string' &&
          eff.reasoningEffort.length > 0
        ) {
          efforts.push(eff.reasoningEffort)
        } else if (typeof eff === 'string' && eff.length > 0) {
          efforts.push(eff)
        }
      }
      if (efforts.length > 0) {
        option.efforts = efforts
      }
    }
    const hasFastTier =
      (Array.isArray(item.serviceTiers) &&
        item.serviceTiers.some((tier) => isRecord(tier) && tier.id === 'fast')) ||
      (Array.isArray(item.additionalSpeedTiers) && item.additionalSpeedTiers.includes('fast'))
    if (hasFastTier) {
      option.fastMode = true
    }
    if (item.isDefault === true) {
      defaultEntry = option
    }
    discovered.push(option)
  }

  if (discovered.length === 0) return null

  const defaultOption: ModelOption = {
    id: 'default',
    label: defaultEntry ? `Default · ${defaultEntry.label}` : 'Default',
    note: 'Your Codex setting',
    ...(defaultEntry ? { resolved: defaultEntry.id } : {}),
    ...(defaultEntry?.efforts ? { efforts: [...defaultEntry.efforts] } : {}),
    ...(defaultEntry?.fastMode ? { fastMode: true } : {}),
  }

  return [defaultOption, ...discovered.filter((m) => m.id !== 'default')]
}

export async function probeCodexModels(opts: {
  bin: string
  workDir: string
  spawnFn?: typeof spawn
  timeoutMs?: number
  codexHome?: string
}): Promise<readonly ModelOption[] | null> {
  try {
    await mkdir(opts.workDir, { recursive: true })
  } catch {
    return null
  }
  const client = createJsonRpcClient({
    bin: opts.bin,
    args: buildCodexSpawnArgs(
      undefined,
      undefined,
      opts.codexHome ? await readUserMcpServerNames(opts.codexHome) : [],
    ),
    cwd: opts.workDir,
    spawnFn: opts.spawnFn,
  })
  try {
    const timeout = opts.timeoutMs ?? PROBE_TIMEOUT_MS
    await client.request(
      'initialize',
      {
        clientInfo: { name: 'corvus', version: '0.1.0' },
        capabilities: {},
      },
      timeout,
    )
    client.notify('initialized', {})

    const allItems: unknown[] = []
    let cursor: string | null | undefined
    let pages = 0
    do {
      const response = await client.request('model/list', cursor ? { cursor } : {}, timeout)
      if (!isRecord(response) || !Array.isArray(response.data)) break
      allItems.push(...response.data)
      cursor = typeof response.nextCursor === 'string' ? response.nextCursor : null
      pages += 1
    } while (cursor && pages < 5)

    return parseCodexModelList(allItems)
  } catch {
    return null
  } finally {
    await client.close()
  }
}
