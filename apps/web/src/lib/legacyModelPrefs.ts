import type { ModelChoice } from '@corvus/shared/models'

// One-time browser localStorage migration into server-stored global default model settings.
const LEGACY_KEYS = {
  provider: 'corvus.prefs.provider',
  model: 'corvus.prefs.model',
  effort: 'corvus.prefs.effort',
  fastMode: 'corvus.prefs.fastMode',
} as const

export function readLegacyModelPrefs(storage: Pick<Storage, 'getItem'>): ModelChoice | null {
  const provider = storage.getItem(LEGACY_KEYS.provider)
  if (!provider) return null
  return {
    provider,
    model: storage.getItem(LEGACY_KEYS.model) || 'default',
    effort: storage.getItem(LEGACY_KEYS.effort) || 'default',
    fastMode: storage.getItem(LEGACY_KEYS.fastMode) === 'true',
  }
}

export function hasLegacyModelPrefs(storage: Pick<Storage, 'getItem'>): boolean {
  return Object.values(LEGACY_KEYS).some((key) => storage.getItem(key) !== null)
}

export function clearLegacyModelPrefs(storage: Pick<Storage, 'removeItem'>): void {
  for (const key of Object.values(LEGACY_KEYS)) storage.removeItem(key)
}
