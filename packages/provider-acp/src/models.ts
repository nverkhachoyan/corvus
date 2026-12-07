import type { JsonRpcClient } from '@corvus/provider-core/jsonrpc'
import { isRecord } from '@corvus/provider-core/process'
import type { ModelOption } from '@corvus/provider-core/types'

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
  client: Pick<JsonRpcClient, 'request'>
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
