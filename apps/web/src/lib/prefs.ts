import type { ProviderDto } from '@corvus/shared'
import { readStored, writeStored } from './storage.ts'

const MODEL_KEY = 'corvus.prefs.model'
const EFFORT_KEY = 'corvus.prefs.effort'
const FAST_KEY = 'corvus.prefs.fastMode'

export type ModelPrefs = {
  model: string
  effort: string
  fastMode: boolean
}

export function readModelPrefs(): ModelPrefs {
  return {
    model: readStored(MODEL_KEY) || 'default',
    effort: readStored(EFFORT_KEY) || 'default',
    fastMode: readStored(FAST_KEY) === 'true',
  }
}

export function writeModelPrefs(prefs: ModelPrefs): void {
  writeStored(MODEL_KEY, prefs.model)
  writeStored(EFFORT_KEY, prefs.effort)
  writeStored(FAST_KEY, prefs.fastMode ? 'true' : 'false')
}

/** Clamps saved preferences against the active provider's supported models and capabilities. */
export function resolvePrefsForProvider(
  prefs: ModelPrefs,
  provider: ProviderDto | null,
): ModelPrefs {
  if (!provider || provider.models.length === 0) return prefs
  const modelOpt =
    provider.models.find((m) => m.id === prefs.model) ??
    provider.models.find((m) => m.id === 'default')
  const model = modelOpt?.id ?? 'default'
  const effort =
    prefs.effort !== 'default' && modelOpt?.efforts?.includes(prefs.effort)
      ? prefs.effort
      : 'default'
  const fastMode = prefs.fastMode && Boolean(modelOpt?.fastMode) && !provider.fastModeUnavailable
  return { model, effort, fastMode }
}
