import type { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import {
  createJsonRpcClient,
  type JsonRpcClient,
  JsonRpcError,
  type JsonRpcServerRequestHandler,
} from '@corvus/provider-core/jsonrpc'
import {
  extractTextOutput,
  formatPromptWithSystemAndHistory,
  isRecord,
  stripCorvusPrefix,
} from '@corvus/provider-core/process'
import type {
  CompleteInput,
  CompleteResult,
  McpLaunch,
  ModelOption,
} from '@corvus/provider-core/types'
import type { ChatEvent } from '@corvus/shared/chat'

export type AcpMcpServerStdio = {
  name: string
  command: string
  args: string[]
  env: { name: string; value: string }[]
}

export function buildAcpMcpServers(
  mcp: McpLaunch,
  mcpEnv?: Record<string, string>,
): AcpMcpServerStdio[] {
  const mergedEnv = { ...mcp.env, ...mcpEnv }
  return [
    {
      name: 'corvus',
      command: mcp.command,
      args: [...mcp.args],
      env: Object.entries(mergedEnv).map(([name, value]) => ({ name, value })),
    },
  ]
}

function hasServerPrefix(name: string, server: string): boolean {
  return (
    name.startsWith(`mcp__${server}__`) ||
    name.startsWith(`mcp_${server}_`) ||
    name.startsWith(`${server}__`) ||
    name.startsWith(`${server}.`) ||
    name.startsWith(`${server}:`)
  )
}

/** Sandbox invariant: only allow Corvus MCP tools; reject all built-in shell/edit/fs/web tools. */
export function isCorvusAcpToolCall(toolCall: unknown, allowedServer = 'corvus'): boolean {
  if (!isRecord(toolCall)) return false

  const meta = isRecord(toolCall._meta) ? toolCall._meta : undefined
  const rawInput = isRecord(toolCall.rawInput) ? toolCall.rawInput : undefined

  for (const ns of ['antigravity', 'gemini-cli'] as const) {
    if (meta && isRecord(meta[ns]) && isRecord(meta[ns].mcp)) {
      const mcpMeta = meta[ns].mcp
      const serverName =
        typeof mcpMeta.server_name === 'string'
          ? mcpMeta.server_name
          : typeof mcpMeta.serverName === 'string'
            ? mcpMeta.serverName
            : undefined
      if (serverName !== undefined) {
        return serverName === allowedServer
      }
    }
  }

  // Grok routes MCP calls via `use_tool` with `rawInput.tool_name = '<server>__*'`.
  if (meta && isRecord(meta['x.ai/tool'])) {
    const xaiToolName = meta['x.ai/tool'].name
    if (xaiToolName === 'use_tool') {
      const target = typeof rawInput?.tool_name === 'string' ? rawInput.tool_name : ''
      return target.startsWith(`${allowedServer}__`)
    }
    if (typeof xaiToolName === 'string' && xaiToolName.length > 0) {
      return hasServerPrefix(xaiToolName, allowedServer)
    }
  }

  if (meta && typeof meta.mcpServer === 'string') {
    return meta.mcpServer === allowedServer
  }
  if (meta && isRecord(meta.mcp)) {
    const serverName =
      typeof meta.mcp.serverName === 'string'
        ? meta.mcp.serverName
        : typeof meta.mcp.server_name === 'string'
          ? meta.mcp.server_name
          : undefined
    if (serverName !== undefined) {
      return serverName === allowedServer
    }
  }
  if (rawInput && typeof rawInput.server === 'string') {
    return rawInput.server === allowedServer
  }
  if (
    rawInput &&
    typeof rawInput.tool_name === 'string' &&
    hasServerPrefix(rawInput.tool_name, allowedServer)
  ) {
    return true
  }

  if (typeof toolCall.name === 'string' && toolCall.name.length > 0) {
    return hasServerPrefix(toolCall.name, allowedServer)
  }

  const title = typeof toolCall.title === 'string' ? toolCall.title : ''
  if (hasServerPrefix(title, allowedServer)) return true

  return false
}

function pickPermissionOptionId(
  options: unknown,
  preferredKinds: readonly string[],
): string | null {
  if (!Array.isArray(options)) return null
  for (const kind of preferredKinds) {
    for (const option of options) {
      if (
        isRecord(option) &&
        option.kind === kind &&
        typeof option.optionId === 'string' &&
        option.optionId.length > 0
      ) {
        return option.optionId
      }
    }
  }
  return null
}

/** Sandbox handler: approves only `allowedServer` MCP permissions and rejects all `fs/*`/`terminal/*` callbacks. */
export function createCorvusAcpServerRequestHandler(
  allowedServer: string | null = 'corvus',
): JsonRpcServerRequestHandler {
  return (method: string, params: unknown) => {
    if (method === 'session/request_permission' || method === 'session/requestPermission') {
      const req = isRecord(params) ? params : {}
      const allowed =
        allowedServer !== null &&
        allowedServer.length > 0 &&
        isCorvusAcpToolCall(req.toolCall, allowedServer)
      if (allowed) {
        const optionId = pickPermissionOptionId(req.options, ['allow_once', 'allow_always'])
        if (optionId) {
          return { outcome: { outcome: 'selected', optionId } }
        }
        return { outcome: { outcome: 'selected', optionId: 'proceed_once' } }
      }
      const rejectId = pickPermissionOptionId(req.options, ['reject_once', 'reject_always'])
      if (rejectId) {
        return { outcome: { outcome: 'selected', optionId: rejectId } }
      }
      return { outcome: { outcome: 'cancelled' } }
    }

    if (method.startsWith('fs/') || method.startsWith('terminal/')) {
      throw new JsonRpcError(-32601, `Method '${method}' is disabled by Corvus read-only sandbox`)
    }

    throw new JsonRpcError(-32601, `Unsupported client method: ${method}`)
  }
}

function extractToolNameAndInput(update: Record<string, unknown>): {
  name: string
  input: unknown
} {
  const meta = isRecord(update._meta) ? update._meta : undefined
  const rawInput = isRecord(update.rawInput) ? update.rawInput : undefined

  // Grok routes MCP tools through `use_tool` with rawInput.tool_name = 'corvus__<tool>'.
  if (
    meta &&
    isRecord(meta['x.ai/tool']) &&
    meta['x.ai/tool'].name === 'use_tool' &&
    rawInput &&
    typeof rawInput.tool_name === 'string'
  ) {
    const cleanName = stripCorvusPrefix(rawInput.tool_name)
    const innerInput =
      rawInput.arguments !== undefined
        ? rawInput.arguments
        : rawInput.input !== undefined
          ? rawInput.input
          : rawInput.tool_input !== undefined
            ? rawInput.tool_input
            : {}
    return { name: cleanName, input: innerInput }
  }

  // Antigravity / Gemini CLI / generic MCP metadata: _meta.{antigravity,'gemini-cli',mcp}.{tool_name,toolName}
  for (const mcpMeta of [
    meta && isRecord(meta.antigravity) && isRecord(meta.antigravity.mcp)
      ? meta.antigravity.mcp
      : undefined,
    meta && isRecord(meta['gemini-cli']) && isRecord(meta['gemini-cli'].mcp)
      ? meta['gemini-cli'].mcp
      : undefined,
    meta && isRecord(meta.mcp) ? meta.mcp : undefined,
  ]) {
    if (!mcpMeta) continue
    const toolName =
      typeof mcpMeta.tool_name === 'string'
        ? mcpMeta.tool_name
        : typeof mcpMeta.toolName === 'string'
          ? mcpMeta.toolName
          : undefined
    if (toolName) {
      return {
        name: stripCorvusPrefix(toolName),
        input: update.rawInput ?? {},
      }
    }
  }

  const rawName =
    (typeof rawInput?.tool_name === 'string' && rawInput.tool_name) ||
    (typeof update.name === 'string' && update.name) ||
    (typeof update.title === 'string' && update.title) ||
    'tool'

  return {
    name: stripCorvusPrefix(rawName),
    input: update.rawInput ?? {},
  }
}

function extractAcpToolResult(update: Record<string, unknown>): {
  output: string
  isError: boolean
} {
  const status = typeof update.status === 'string' ? update.status : ''
  const rawOutput = update.rawOutput

  // Grok MCP result wrapper: { type: 'MCP', output: { OkayOutput } | { Error } }
  if (isRecord(rawOutput) && rawOutput.type === 'MCP' && isRecord(rawOutput.output)) {
    if (typeof rawOutput.output.Error === 'string') {
      return { output: rawOutput.output.Error, isError: true }
    }
    if (typeof rawOutput.output.OkayOutput === 'string') {
      return { output: rawOutput.output.OkayOutput, isError: status === 'failed' }
    }
  }

  const contentText = extractTextOutput(update.content)
  const output = contentText.length > 0 ? contentText : extractTextOutput(rawOutput)
  return {
    output,
    isError: status === 'failed' || status === 'error',
  }
}

export type AcpUpdateNormalizer = {
  handleNotification(method: string, params: unknown): ChatEvent[]
}

export function createAcpUpdateNormalizer(): AcpUpdateNormalizer {
  const emittedCalls = new Set<string>()
  const emittedResults = new Set<string>()

  return {
    handleNotification(method: string, params: unknown): ChatEvent[] {
      if (method !== 'session/update' || !isRecord(params)) return []
      const update = isRecord(params.update) ? params.update : params
      const kind = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : ''

      if (kind === 'agent_message_chunk' || kind === 'agent_thought_chunk') {
        const content = update.content
        if (isRecord(content) && content.type === 'text' && typeof content.text === 'string') {
          if (content.text.length > 0) {
            return [
              { type: kind === 'agent_message_chunk' ? 'text' : 'thinking', text: content.text },
            ]
          }
        }
        return []
      }

      if (kind === 'tool_call' || kind === 'tool_call_update') {
        const toolCallId =
          typeof update.toolCallId === 'string' && update.toolCallId.length > 0
            ? update.toolCallId
            : undefined
        if (!toolCallId) return []

        const events: ChatEvent[] = []
        if (!emittedCalls.has(toolCallId)) {
          emittedCalls.add(toolCallId)
          const { name, input } = extractToolNameAndInput(update)
          events.push({ type: 'tool_call', id: toolCallId, name, input })
        }

        const status = typeof update.status === 'string' ? update.status : ''
        if (
          (status === 'completed' || status === 'failed' || status === 'error') &&
          !emittedResults.has(toolCallId)
        ) {
          emittedResults.add(toolCallId)
          const { output, isError } = extractAcpToolResult(update)
          events.push({ type: 'tool_result', id: toolCallId, output, isError })
        }
        return events
      }

      return []
    },
  }
}

const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const EFFORT_SUFFIX_RE = /^(.+?)\s*\((minimal|low|medium|high|xhigh|max)\)$/i
const CANONICAL_EFFORT_PREFERENCE = ['medium', 'high', 'low', 'xhigh', 'max', 'minimal']

function sortEffortValues(values: string[]): string[] {
  return [...values].sort((a, b) => {
    const ia = EFFORT_ORDER.indexOf(a)
    const ib = EFFORT_ORDER.indexOf(b)
    if (ia === -1 && ib === -1) return a.localeCompare(b)
    if (ia === -1) return 1
    if (ib === -1) return -1
    return ia - ib
  })
}

type EffortVariantGroup = {
  baseLabel: string
  canonicalId: string
  variants: Map<string, string>
  option: ModelOption
}

type CollapsedAcpModels = {
  models: ModelOption[]
  hasEffortVariants: boolean
  toCanonical(rawId: string): string
  resolveVariant(modelId: string, effort: string): string | null
}

/** Collapses effort-suffixed model labels (e.g. `Model (Low)`) into one option with `efforts`. */
function collapseAcpEffortModels(rawModels: readonly ModelOption[]): CollapsedAcpModels {
  const groupsByBase = new Map<
    string,
    {
      baseLabel: string
      variants: Map<string, ModelOption>
      orderIndex: number
    }
  >()
  const entries: (
    | { kind: 'single'; option: ModelOption }
    | { kind: 'group'; baseLabel: string }
  )[] = []

  for (const option of rawModels) {
    const match = EFFORT_SUFFIX_RE.exec(option.label)
    if (!match?.[1] || !match[2]) {
      entries.push({ kind: 'single', option })
      continue
    }
    const baseLabel = match[1].trim()
    const effort = match[2].toLowerCase()
    let group = groupsByBase.get(baseLabel)
    if (!group) {
      group = { baseLabel, variants: new Map(), orderIndex: entries.length }
      groupsByBase.set(baseLabel, group)
      entries.push({ kind: 'group', baseLabel })
    }
    if (!group.variants.has(effort)) {
      group.variants.set(effort, option)
    }
  }

  const resolvedGroups = new Map<string, EffortVariantGroup>()
  const rawIdToGroup = new Map<string, EffortVariantGroup>()

  for (const [baseLabel, group] of groupsByBase) {
    const efforts = sortEffortValues([...group.variants.keys()])
    const preferredEffort =
      CANONICAL_EFFORT_PREFERENCE.find((e) => group.variants.has(e)) ?? efforts[0]
    const canonicalEntry =
      (preferredEffort ? group.variants.get(preferredEffort) : undefined) ??
      group.variants.values().next().value
    if (!canonicalEntry) continue

    const note =
      canonicalEntry.note ?? [...group.variants.values()].find((v) => v.note !== undefined)?.note
    const fastMode = [...group.variants.values()].some((v) => v.fastMode)
    const variants = new Map<string, string>()
    for (const [eff, opt] of group.variants) {
      variants.set(eff, opt.id)
    }
    const option: ModelOption = {
      id: canonicalEntry.id,
      label: baseLabel,
      ...(note ? { note } : {}),
      efforts,
      ...(fastMode ? { fastMode: true } : {}),
    }
    const resolved: EffortVariantGroup = {
      baseLabel,
      canonicalId: canonicalEntry.id,
      variants,
      option,
    }
    resolvedGroups.set(baseLabel, resolved)
    for (const opt of group.variants.values()) {
      rawIdToGroup.set(opt.id, resolved)
    }
  }

  const models: ModelOption[] = []
  for (const entry of entries) {
    if (entry.kind === 'single') {
      models.push(entry.option)
    } else {
      const resolved = resolvedGroups.get(entry.baseLabel)
      if (resolved) models.push(resolved.option)
    }
  }

  return {
    models,
    hasEffortVariants: resolvedGroups.size > 0,
    toCanonical(rawId: string): string {
      return rawIdToGroup.get(rawId)?.canonicalId ?? rawId
    },
    resolveVariant(modelId: string, effort: string): string | null {
      const group = rawIdToGroup.get(modelId)
      if (!group) return null
      return group.variants.get(effort.toLowerCase()) ?? null
    },
  }
}

function extractRawAcpModels(modelState: unknown): {
  currentModelId?: string
  rawModels: ModelOption[]
} | null {
  if (!isRecord(modelState) || !Array.isArray(modelState.availableModels)) {
    return null
  }
  const currentModelId =
    typeof modelState.currentModelId === 'string' && modelState.currentModelId.length > 0
      ? modelState.currentModelId
      : undefined

  const rawModels: ModelOption[] = []
  for (const entry of modelState.availableModels) {
    if (!isRecord(entry)) continue
    const id =
      typeof entry.modelId === 'string'
        ? entry.modelId
        : typeof entry.id === 'string'
          ? entry.id
          : undefined
    if (!id || id.length === 0) continue
    const label =
      typeof entry.name === 'string' && entry.name.trim().length > 0 ? entry.name.trim() : id
    const option: ModelOption = { id, label }
    if (typeof entry.description === 'string' && entry.description.trim().length > 0) {
      option.note = entry.description.trim()
    }
    const meta = isRecord(entry._meta) ? entry._meta : undefined
    if (meta && Array.isArray(meta.reasoningEfforts)) {
      const efforts: string[] = []
      for (const eff of meta.reasoningEfforts) {
        if (isRecord(eff) && typeof eff.value === 'string' && eff.value.length > 0) {
          efforts.push(eff.value)
        } else if (typeof eff === 'string' && eff.length > 0) {
          efforts.push(eff)
        }
      }
      if (efforts.length > 0) {
        option.efforts = sortEffortValues(efforts)
      }
    }
    rawModels.push(option)
  }

  return { currentModelId, rawModels }
}

function buildModelOptionsWithDefault(
  collapsed: CollapsedAcpModels,
  currentModelId: string | undefined,
  defaultNote: string,
): ModelOption[] {
  const resolvedCurrentId = currentModelId ? collapsed.toCanonical(currentModelId) : undefined
  const defaultMatch = resolvedCurrentId
    ? collapsed.models.find((m) => m.id === resolvedCurrentId)
    : undefined
  const defaultOption: ModelOption = {
    id: 'default',
    label: defaultMatch ? `Default · ${defaultMatch.label}` : 'Default',
    note: defaultNote,
    ...(resolvedCurrentId ? { resolved: resolvedCurrentId } : {}),
    ...(defaultMatch?.efforts ? { efforts: [...defaultMatch.efforts] } : {}),
    ...(defaultMatch?.fastMode ? { fastMode: true } : {}),
  }

  return [defaultOption, ...collapsed.models.filter((m) => m.id !== 'default')]
}

export function parseAcpModelState(modelState: unknown, defaultNote: string): ModelOption[] | null {
  const extracted = extractRawAcpModels(modelState)
  if (!extracted || extracted.rawModels.length === 0) return null
  const collapsed = collapseAcpEffortModels(extracted.rawModels)
  return buildModelOptionsWithDefault(collapsed, extracted.currentModelId, defaultNote)
}

export type AcpConfigOptionInfo = {
  id: string
  category?: string
  currentValue?: string
  options: { value: string; name?: string; description?: string }[]
}

export function parseAcpConfigOptions(sessionResult: unknown): AcpConfigOptionInfo[] {
  if (!isRecord(sessionResult) || !Array.isArray(sessionResult.configOptions)) {
    return []
  }
  const result: AcpConfigOptionInfo[] = []
  for (const entry of sessionResult.configOptions) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id.length === 0) continue
    const options: { value: string; name?: string; description?: string }[] = []
    if (Array.isArray(entry.options)) {
      for (const opt of entry.options) {
        if (!isRecord(opt)) continue
        if (typeof opt.value === 'string' && opt.value.length > 0) {
          options.push({
            value: opt.value,
            ...(typeof opt.name === 'string' && opt.name.trim().length > 0
              ? { name: opt.name.trim() }
              : {}),
            ...(typeof opt.description === 'string' && opt.description.trim().length > 0
              ? { description: opt.description.trim() }
              : {}),
          })
        } else if (Array.isArray(opt.options)) {
          for (const nested of opt.options) {
            if (!isRecord(nested) || typeof nested.value !== 'string' || nested.value.length === 0)
              continue
            options.push({
              value: nested.value,
              ...(typeof nested.name === 'string' && nested.name.trim().length > 0
                ? { name: nested.name.trim() }
                : {}),
              ...(typeof nested.description === 'string' && nested.description.trim().length > 0
                ? { description: nested.description.trim() }
                : {}),
            })
          }
        }
      }
    }
    result.push({
      id: entry.id,
      ...(typeof entry.category === 'string' ? { category: entry.category } : {}),
      ...(typeof entry.currentValue === 'string' && entry.currentValue.length > 0
        ? { currentValue: entry.currentValue }
        : {}),
      options,
    })
  }
  return result
}

export function parseAcpModelsFromConfigOptions(
  sessionResult: unknown,
  defaultNote: string,
): ModelOption[] | null {
  const configs = parseAcpConfigOptions(sessionResult)
  const modelConfig = configs.find((c) => c.category === 'model' || c.id === 'model')
  if (!modelConfig || modelConfig.options.length === 0) return null

  const effortConfig = configs.find(
    (c) => c.category === 'thought_level' || c.id === 'thought_level' || c.id === 'effort',
  )
  const sharedEfforts =
    effortConfig && effortConfig.options.length > 0
      ? sortEffortValues(effortConfig.options.map((o) => o.value))
      : undefined

  const rawModels: ModelOption[] = modelConfig.options.map((opt) => ({
    id: opt.value,
    label: opt.name ?? opt.value,
    ...(opt.description ? { note: opt.description } : {}),
  }))

  const collapsed = collapseAcpEffortModels(rawModels)
  if (!collapsed.hasEffortVariants && sharedEfforts) {
    for (const model of collapsed.models) {
      if (!model.efforts) model.efforts = [...sharedEfforts]
    }
  }

  return buildModelOptionsWithDefault(collapsed, modelConfig.currentValue, defaultNote)
}

function getCollapsedSessionModels(sessionResult: unknown): CollapsedAcpModels | null {
  if (!isRecord(sessionResult)) return null
  const fromState = extractRawAcpModels(sessionResult.models)
  if (fromState && fromState.rawModels.length > 0) {
    return collapseAcpEffortModels(fromState.rawModels)
  }
  const modelConfig = parseAcpConfigOptions(sessionResult).find(
    (c) => c.category === 'model' || c.id === 'model',
  )
  if (modelConfig && modelConfig.options.length > 0) {
    return collapseAcpEffortModels(
      modelConfig.options.map((opt) => ({
        id: opt.value,
        label: opt.name ?? opt.value,
        ...(opt.description ? { note: opt.description } : {}),
      })),
    )
  }
  return null
}

export async function applyAcpModelAndEffort(opts: {
  client: JsonRpcClient
  sessionId: string
  sessionResult: unknown
  model?: string
  effort?: string
  currentModel?: string
  timeoutMs: number
}): Promise<string | undefined> {
  const configs = parseAcpConfigOptions(opts.sessionResult)
  const collapsed = getCollapsedSessionModels(opts.sessionResult)

  let activeRawModel = opts.currentModel
  let targetRawModel: string | undefined
  let effortAppliedViaModelVariant = false

  const baseModelId = opts.model && opts.model !== 'default' ? opts.model : activeRawModel

  if (opts.effort && opts.effort !== 'default' && baseModelId && collapsed) {
    const variantId = collapsed.resolveVariant(baseModelId, opts.effort)
    if (variantId) {
      targetRawModel = variantId
      effortAppliedViaModelVariant = true
    }
  }

  if (!targetRawModel && opts.model && opts.model !== 'default') {
    targetRawModel = opts.model
  }

  if (targetRawModel && targetRawModel !== activeRawModel) {
    let updated = false
    try {
      await opts.client.request(
        'session/set_model',
        { sessionId: opts.sessionId, modelId: targetRawModel },
        opts.timeoutMs,
      )
      activeRawModel = targetRawModel
      updated = true
    } catch {
      // Fall through to session/set_config_option when supported.
    }
    if (!updated) {
      const modelConfig = configs.find((c) => c.category === 'model' || c.id === 'model')
      if (modelConfig) {
        try {
          await opts.client.request(
            'session/set_config_option',
            { sessionId: opts.sessionId, configId: modelConfig.id, value: targetRawModel },
            opts.timeoutMs,
          )
          activeRawModel = targetRawModel
        } catch {
          // Best-effort; keep current model if unsupported.
        }
      }
    }
  }

  if (!effortAppliedViaModelVariant && opts.effort && opts.effort !== 'default') {
    const effortConfig = configs.find(
      (c) => c.category === 'thought_level' || c.id === 'thought_level' || c.id === 'effort',
    )
    if (effortConfig) {
      try {
        await opts.client.request(
          'session/set_config_option',
          { sessionId: opts.sessionId, configId: effortConfig.id, value: opts.effort },
          opts.timeoutMs,
        )
      } catch {
        // Best-effort; ignore if unsupported.
      }
    }
  }

  if (!activeRawModel) return undefined
  return collapsed ? collapsed.toCanonical(activeRawModel) : activeRawModel
}

const ACP_INIT_TIMEOUT_MS = 30_000
const ACP_SESSION_TIMEOUT_MS = 30_000
const ACP_COMPLETE_TIMEOUT_MS = 15 * 60_000

export type AcpCompleteOptions = {
  label: string
  bin: string
  args: readonly string[]
  workDir: string
  env?: NodeJS.ProcessEnv
  spawnFn?: typeof spawn
  initMeta?: Record<string, unknown>
  cancelMeta?: Record<string, unknown>
  /** Prepend `input.system` to the prompt text when the CLI has no system-prompt flag/profile. */
  inlineSystem?: boolean
  initTimeoutMs?: number
  sessionTimeoutMs?: number
}

function extractAcpSessionModel(
  sessionResult: unknown,
  initResult: unknown,
  requestedModel: string | undefined,
): string | null {
  if (isRecord(sessionResult) && isRecord(sessionResult.models)) {
    const id = sessionResult.models.currentModelId
    if (typeof id === 'string' && id.length > 0) return id
  }
  if (isRecord(initResult) && isRecord(initResult._meta) && isRecord(initResult._meta.modelState)) {
    const id = initResult._meta.modelState.currentModelId
    if (typeof id === 'string' && id.length > 0) return id
  }
  if (requestedModel && requestedModel !== 'default') return requestedModel
  return null
}

function extractAcpCostUsd(promptResult: unknown): number | null {
  if (!isRecord(promptResult)) return null
  if (typeof promptResult.costUsd === 'number') return promptResult.costUsd
  if (typeof promptResult.total_cost_usd === 'number') return promptResult.total_cost_usd
  if (isRecord(promptResult._meta) && typeof promptResult._meta.costUsd === 'number') {
    return promptResult._meta.costUsd
  }
  if (isRecord(promptResult.usage) && typeof promptResult.usage.costUsd === 'number') {
    return promptResult.usage.costUsd
  }
  return null
}

export async function acpComplete(
  opts: AcpCompleteOptions,
  input: CompleteInput,
): Promise<CompleteResult> {
  if (input.signal?.aborted) {
    throw new Error('Cancelled')
  }

  await mkdir(opts.workDir, { recursive: true })
  if (input.signal?.aborted) {
    throw new Error('Cancelled')
  }

  const normalizer = createAcpUpdateNormalizer()
  const chunks: string[] = []
  let promptActive = false

  let client: JsonRpcClient
  try {
    client = createJsonRpcClient({
      bin: opts.bin,
      args: opts.args,
      cwd: opts.workDir,
      env: opts.env,
      spawnFn: opts.spawnFn,
      onServerRequest: createCorvusAcpServerRequestHandler(null),
      onNotification: (method, params) => {
        if (!promptActive) return
        const events = normalizer.handleNotification(method, params)
        for (const event of events) {
          if (event.type === 'text') {
            chunks.push(event.text)
          }
        }
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to start '${opts.bin}': ${message}`)
  }

  let activeSessionId: string | undefined
  let aborted = false

  const onAbort = () => {
    aborted = true
    if (activeSessionId) {
      client.notify('session/cancel', {
        sessionId: activeSessionId,
        ...(opts.cancelMeta ? { _meta: opts.cancelMeta } : {}),
      })
    }
    void client.close()
  }
  input.signal?.addEventListener('abort', onAbort, { once: true })
  if (input.signal?.aborted) {
    onAbort()
  }

  const initTimeout = opts.initTimeoutMs ?? ACP_INIT_TIMEOUT_MS
  const sessionTimeout = opts.sessionTimeoutMs ?? ACP_SESSION_TIMEOUT_MS
  const promptTimeout = input.timeoutMs ?? ACP_COMPLETE_TIMEOUT_MS

  try {
    if (aborted) throw new Error('Cancelled')

    const initResult = await client.request(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'corvus', version: '0.1.0' },
        ...(opts.initMeta ? { _meta: opts.initMeta } : {}),
      },
      initTimeout,
    )
    if (aborted) throw new Error('Cancelled')

    const sessionResult = await client.request(
      'session/new',
      {
        cwd: opts.workDir,
        mcpServers: [],
      },
      sessionTimeout,
    )
    const sessionId =
      isRecord(sessionResult) && typeof sessionResult.sessionId === 'string'
        ? sessionResult.sessionId
        : undefined
    if (!sessionId) {
      throw new Error(`${opts.label} ACP session/new returned no sessionId`)
    }
    activeSessionId = sessionId
    if (aborted) throw new Error('Cancelled')

    const reportedModel =
      (await applyAcpModelAndEffort({
        client,
        sessionId,
        sessionResult,
        model: input.model,
        currentModel: extractAcpSessionModel(sessionResult, initResult, input.model) ?? undefined,
        timeoutMs: sessionTimeout,
      })) ?? null
    if (aborted) throw new Error('Cancelled')

    const promptText = opts.inlineSystem
      ? formatPromptWithSystemAndHistory(input.system, input.text, [], false)
      : input.text

    const promptBlocks: Record<string, unknown>[] = [
      ...(input.images ?? []).map((img) => ({
        type: 'image',
        mimeType: img.mediaType,
        data: Buffer.from(img.data).toString('base64'),
      })),
      { type: 'text', text: promptText },
    ]

    promptActive = true
    const promptResult = await client.request(
      'session/prompt',
      {
        sessionId,
        prompt: promptBlocks,
      },
      promptTimeout,
    )
    promptActive = false

    if (aborted || input.signal?.aborted) {
      throw new Error('Cancelled')
    }

    const stopReason =
      isRecord(promptResult) && typeof promptResult.stopReason === 'string'
        ? promptResult.stopReason
        : 'end_turn'
    if (stopReason === 'cancelled') {
      throw new Error('Cancelled')
    }

    return {
      text: chunks.join(''),
      model: reportedModel,
      costUsd: extractAcpCostUsd(promptResult),
    }
  } catch (err) {
    promptActive = false
    if (aborted || input.signal?.aborted) {
      throw new Error('Cancelled')
    }
    const raw = err instanceof Error ? err.message : String(err)
    const stderrTail = client.stderrTail()
    const detail = stderrTail && !raw.includes(stderrTail) ? `${raw}\nstderr:\n${stderrTail}` : raw
    throw new Error(detail.startsWith(opts.label) ? detail : `${opts.label} failed: ${detail}`)
  } finally {
    input.signal?.removeEventListener('abort', onAbort)
    await client.close()
  }
}
