import type { ModelChoice } from '@corvus/shared/models'
import { shortModelName } from '@corvus/shared/models'
import type { ProviderDto } from '@corvus/shared/providers'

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
  const match = findModel(id, providers)
  if (match) return modelDisplayName(match.model.label)
  // A Claude model the provider no longer lists: `claude-opus-4-7` → "Opus 4.7".
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id)
  if (claude?.[1] && claude[2] && claude[3]) {
    return `${claude[1][0]?.toUpperCase()}${claude[1].slice(1)} ${claude[2]}.${claude[3]}`
  }
  return id
}

function findModel(id: string, providers: readonly ProviderDto[]) {
  for (const provider of providers) {
    const model = provider.models.find(
      (m) => m.id !== 'default' && (m.resolved === id || m.id === id),
    )
    if (model) return { provider, model }
  }
  return null
}

/** Whose models a provider runs, for its mark beside a model name. */
export type ModelBrand = 'claude' | 'openai' | 'gemini' | 'grok'

const PROVIDER_BRANDS: Record<string, ModelBrand> = {
  'claude-code': 'claude',
  codex: 'openai',
  gemini: 'gemini',
  grok: 'grok',
}

export function providerBrand(providerId: string): ModelBrand | null {
  return PROVIDER_BRANDS[providerId] ?? null
}

/**
 * The brand of a model id an answer reports: from the provider that lists it, otherwise from
 * the id's family name (`claude-…`, `gpt-…`, `gemini-…`, `grok-…`).
 */
export function modelBrandForId(id: string, providers: readonly ProviderDto[]): ModelBrand | null {
  const match = findModel(id, providers)
  const listed = match ? providerBrand(match.provider.id) : null
  if (listed) return listed
  if (/^(claude|opus|sonnet|haiku|fable)\b/.test(id)) return 'claude'
  if (/^(gpt|codex|o\d)\b/.test(id)) return 'openai'
  if (id.startsWith('gemini')) return 'gemini'
  if (id.startsWith('grok')) return 'grok'
  return null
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
