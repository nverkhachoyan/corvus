import type { ProviderDto } from '@corvus/shared'
import type { ModelChoice } from '@corvus/shared/models'
import { shortModelName } from '@corvus/shared/models'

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

/** A model option's short name: "Default · Opus 5.5" reads as "Opus 5.5". */
export const modelDisplayName = shortModelName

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

/**
 * Before M19 the composer kept its last pick in this browser. Read once, so the pick can move
 * into the global default; null when the browser never had one.
 */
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
