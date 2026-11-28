import type { ProviderDto } from '@corvus/shared'
import { readStored, writeStored } from './storage.ts'

const PROVIDER_KEY = 'corvus.prefs.provider'
const MODEL_KEY = 'corvus.prefs.model'
const EFFORT_KEY = 'corvus.prefs.effort'
const FAST_KEY = 'corvus.prefs.fastMode'

export type ModelPrefs = {
  provider: string | null
  model: string
  effort: string
  fastMode: boolean
}

export function readModelPrefs(): ModelPrefs {
  return {
    provider: readStored(PROVIDER_KEY) || null,
    model: readStored(MODEL_KEY) || 'default',
    effort: readStored(EFFORT_KEY) || 'default',
    fastMode: readStored(FAST_KEY) === 'true',
  }
}

export function writeModelPrefs(prefs: ModelPrefs): void {
  if (prefs.provider) {
    writeStored(PROVIDER_KEY, prefs.provider)
  }
  writeStored(MODEL_KEY, prefs.model)
  writeStored(EFFORT_KEY, prefs.effort)
  writeStored(FAST_KEY, prefs.fastMode ? 'true' : 'false')
}

/** Picks the preferred provider if available, otherwise the first available provider. */
export function resolveProvider(
  preferredId: string | null | undefined,
  providers: readonly ProviderDto[],
): ProviderDto | null {
  if (preferredId) {
    const match = providers.find((p) => p.id === preferredId && p.available)
    if (match) return match
  }
  return providers.find((p) => p.available) ?? null
}

/** Clamps saved preferences against the active provider's supported models and capabilities. */
export function resolvePrefsForProvider(
  prefs: ModelPrefs,
  provider: ProviderDto | null,
): ModelPrefs {
  if (!provider || provider.models.length === 0) {
    return { ...prefs, provider: provider?.id ?? prefs.provider }
  }
  const modelOpt =
    provider.models.find((m) => m.id === prefs.model) ??
    provider.models.find((m) => m.id === 'default')
  const model = modelOpt?.id ?? 'default'
  const effort =
    prefs.effort !== 'default' && modelOpt?.efforts?.includes(prefs.effort)
      ? prefs.effort
      : 'default'
  const fastMode = prefs.fastMode && Boolean(modelOpt?.fastMode) && !provider.fastModeUnavailable
  return { provider: provider.id, model, effort, fastMode }
}

/** A model option's short name: "Default · Opus 5.5" reads as "Opus 5.5". */
export function modelDisplayName(label: string): string {
  const parts = label.split(' · ')
  return parts.length > 1 && parts[0] === 'Default' ? parts.slice(1).join(' · ') : label
}

/** The friendly name of a model id an answer reports (`claude-opus-5-5` → "Opus 5.5"). */
export function modelNameForId(id: string, providers: readonly ProviderDto[]): string {
  for (const provider of providers) {
    const match = provider.models.find(
      (m) => m.id !== 'default' && (m.resolved === id || m.id === id),
    )
    if (match) return modelDisplayName(match.label)
  }
  return id
}
