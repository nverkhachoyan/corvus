import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import type { ModelOption } from '@corvus/provider-core/types'

/**
 * Claude Code's model list, read from its startup handshake: a stream-json `initialize`
 * control request that the CLI answers without calling a model. The handshake is the Agent
 * SDK's internal protocol, not a documented CLI feature, so every failure returns null and
 * callers fall back to a static list. The reply also carries account details; only `models`
 * is read.
 */

export type ProbedModel = {
  value: string
  resolvedModel?: string
  displayName: string
  description?: string
  efforts?: string[]
  fastMode?: boolean
}

export type ProbeResult = {
  models: ProbedModel[]
  fastModeReason: string | null
}

const PROBE_ARGS = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--tools',
  '',
  '--setting-sources',
  '',
  '--strict-mcp-config',
  '--no-session-persistence',
  '--fast-mode',
  'on',
]

export async function probeClaudeModels(opts: {
  bin: string
  workDir: string
  spawnFn?: typeof spawn
  timeoutMs?: number
}): Promise<ProbeResult | null> {
  try {
    await mkdir(opts.workDir, { recursive: true })
  } catch {
    return null
  }
  const spawnImpl = opts.spawnFn ?? spawn
  const requestId = `corvus-models-${Date.now()}`

  return new Promise((resolve) => {
    let settled = false
    let buffer = ''
    const child = spawnImpl(opts.bin, PROBE_ARGS, {
      cwd: opts.workDir,
      stdio: ['pipe', 'pipe', 'ignore'],
      detached: true,
    })

    const finish = (result: ProbeResult | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.stdin?.end()
      if (child.exitCode === null && child.pid !== undefined) {
        try {
          process.kill(-child.pid, 'SIGTERM')
        } catch {
          child.kill('SIGTERM')
        }
      }
      resolve(result)
    }

    const timer = setTimeout(() => finish(null), opts.timeoutMs ?? 8000)
    child.on('error', () => finish(null))
    child.on('exit', () => finish(null))
    child.stdin?.on('error', () => finish(null))
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        const result = line ? parseControlResponse(line, requestId) : undefined
        if (result !== undefined) return finish(result)
        newline = buffer.indexOf('\n')
      }
    })

    child.stdin?.write(
      `${JSON.stringify({ type: 'control_request', request_id: requestId, request: { subtype: 'initialize' } })}\n`,
    )
  })
}

/** The probe result of our control_response, null if it's malformed, undefined for other lines. */
export function parseControlResponse(
  line: string,
  requestId: string,
): ProbeResult | null | undefined {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return undefined
  }
  if (!isRecord(value) || value.type !== 'control_response' || !isRecord(value.response)) {
    return undefined
  }
  const { request_id, response } = value.response
  if (request_id !== undefined && request_id !== requestId) return undefined
  if (!isRecord(response) || !Array.isArray(response.models)) return null

  const fastModeReason =
    typeof response.fast_mode_disabled_reason === 'string'
      ? response.fast_mode_disabled_reason
      : null

  const models: ProbedModel[] = []
  for (const entry of response.models) {
    if (!isRecord(entry)) continue
    const {
      value: id,
      resolvedModel,
      displayName,
      description,
      supportedEffortLevels,
      supportsFastMode,
    } = entry
    if (typeof id !== 'string' || typeof displayName !== 'string') continue

    const efforts = Array.isArray(supportedEffortLevels)
      ? supportedEffortLevels.filter((e): e is string => typeof e === 'string')
      : undefined

    models.push({
      value: id,
      displayName,
      ...(typeof resolvedModel === 'string' ? { resolvedModel } : {}),
      ...(typeof description === 'string' ? { description } : {}),
      ...(efforts && efforts.length > 0 ? { efforts } : {}),
      ...(supportsFastMode === true ? { fastMode: true } : {}),
    })
  }
  return models.length > 0 ? { models, fastModeReason } : null
}

/**
 * Picker options from a probe: only the aliases (`default`, `opus`, `sonnet`, ...), not pinned
 * versions. Default is labeled with what it resolves to, e.g. "Default · Opus 5.5".
 */
export function toModelOptions(probed: readonly ProbedModel[]): ModelOption[] {
  const aliases = probed.filter((m) => !m.value.startsWith('claude-'))
  const def = aliases.find((m) => m.value === 'default')
  const options = aliases.map((m): ModelOption => {
    const option: ModelOption = { id: m.value, label: m.displayName }
    if (m.description) option.note = m.description
    if (m.resolvedModel) option.resolved = m.resolvedModel
    if (m.efforts) option.efforts = [...m.efforts]
    if (m.fastMode !== undefined) option.fastMode = m.fastMode
    return option
  })
  if (def) {
    const twin = aliases.find((m) => m.value !== 'default' && m.resolvedModel === def.resolvedModel)
    const name = twin?.displayName ?? def.resolvedModel
    const option = options.find((o) => o.id === 'default')
    if (option) option.label = name ? `Default · ${name}` : 'Default'
  } else {
    options.unshift({ id: 'default', label: 'Default', note: 'Your Claude Code setting' })
  }
  return options
}

export function mapFastModeReason(reason: string | null): string | null {
  if (!reason) return null
  switch (reason) {
    case 'not_first_party':
      return 'Fast mode needs a first-party Anthropic account'
    case 'disabled_by_env':
      return 'Fast mode is disabled by an environment setting'
    case 'model_not_allowed':
      return "Your organization doesn't allow the fast-mode model"
    case 'network_error':
    case 'unknown':
    case 'pending':
      return "Fast mode availability couldn't be checked"
    default:
      return reason
  }
}

export type CachedModels = {
  listModels: (opts?: { probe?: boolean }) => Promise<readonly ModelOption[]>
  fastModeUnavailable: () => Promise<string | null>
}

/** Caches a model probe: successes for 10 minutes, fallbacks for 1, one probe in flight. */
export function cachedModels(
  probe: () => Promise<ProbeResult | null>,
  fallback: readonly ModelOption[],
  now: () => number = Date.now,
): CachedModels {
  let cached: {
    options: readonly ModelOption[]
    fastModeReason: string | null
    expires: number
  } | null = null
  let inFlight: Promise<{
    options: readonly ModelOption[]
    fastModeReason: string | null
  }> | null = null

  const getResult = (): Promise<{
    options: readonly ModelOption[]
    fastModeReason: string | null
  }> => {
    if (cached && cached.expires > now()) {
      return Promise.resolve({
        options: cached.options,
        fastModeReason: cached.fastModeReason,
      })
    }
    inFlight ??= probe()
      .catch(() => null)
      .then((probed) => {
        const options = probed ? toModelOptions(probed.models) : fallback
        const fastModeReason = probed ? probed.fastModeReason : null
        cached = { options, fastModeReason, expires: now() + (probed ? 10 : 1) * 60_000 }
        return { options, fastModeReason }
      })
      .finally(() => {
        inFlight = null
      })
    return inFlight
  }

  return {
    listModels: async (opts?: { probe?: boolean }) => {
      if (opts?.probe === false) {
        if (cached && cached.expires > now()) {
          return cached.options
        }
        return fallback
      }
      const res = await getResult()
      return res.options
    },
    fastModeUnavailable: async () => {
      const res = await getResult()
      return mapFastModeReason(res.fastModeReason)
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
