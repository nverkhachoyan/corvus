import { shortModelName } from '@corvus/shared/models'
import type { ProviderDto } from '@corvus/shared/providers'

export function modelNameForId(id: string, providers: readonly ProviderDto[]): string {
  const match = findModel(id, providers)
  if (match) return shortModelName(match.model.label)
  // Fallback for retired Claude ids (e.g. claude-opus-4-7 -> Opus 4.7).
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
