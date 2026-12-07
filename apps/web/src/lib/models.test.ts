import type { ProviderDto } from '@corvus/shared/providers'
import { describe, expect, it } from 'vitest'
import {
  clearLegacyModelPrefs,
  hasLegacyModelPrefs,
  modelBrandForId,
  modelDisplayName,
  modelNameForId,
  providerBrand,
  readLegacyModelPrefs,
  resolveProvider,
} from './models.ts'

const PROVIDERS: ProviderDto[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    available: true,
    detail: '2.1.332 (Claude Code)',
    models: [
      { id: 'default', label: 'Default', efforts: ['low', 'high'], fastMode: true },
      { id: 'haiku', label: 'Haiku' },
    ],
  },
  {
    id: 'codex',
    label: 'Codex',
    available: false,
    detail: "Codex CLI ('codex') not found in PATH",
    models: [{ id: 'default', label: 'Default' }],
  },
  {
    id: 'grok',
    label: 'Grok CLI',
    available: true,
    detail: 'grok 1.0.92',
    models: [
      { id: 'default', label: 'Default', efforts: ['low', 'medium', 'high', 'xhigh'] },
      { id: 'grok-4.7', label: 'Grok 4.7', efforts: ['low', 'medium', 'high', 'xhigh'] },
    ],
  },
]

describe('resolveProvider', () => {
  it('picks the preferred provider when available', () => {
    expect(resolveProvider('grok', PROVIDERS)?.id).toBe('grok')
  })

  it('falls back to the first available provider when preferred is unavailable or unknown', () => {
    expect(resolveProvider('codex', PROVIDERS)?.id).toBe('claude-code')
    expect(resolveProvider('unknown', PROVIDERS)?.id).toBe('claude-code')
    expect(resolveProvider(null, PROVIDERS)?.id).toBe('claude-code')
  })

  it('returns null when no provider is available', () => {
    const none = PROVIDERS.map((p) => ({ ...p, available: false }))
    expect(resolveProvider('claude-code', none)).toBeNull()
  })
})

describe('legacy model prefs', () => {
  function storage(entries: Record<string, string>) {
    const map = new Map(Object.entries(entries))
    return {
      map,
      getItem: (key: string) => map.get(key) ?? null,
      removeItem: (key: string) => void map.delete(key),
    }
  }

  it('reads the pick this browser kept before M19, then clears it', () => {
    const store = storage({
      'corvus.prefs.provider': 'grok',
      'corvus.prefs.model': 'grok-4.7',
      'corvus.prefs.effort': 'default',
      'corvus.prefs.fastMode': 'false',
      'corvus.theme': 'dark',
    })
    expect(readLegacyModelPrefs(store)).toEqual({
      provider: 'grok',
      model: 'grok-4.7',
      effort: 'default',
      fastMode: false,
    })
    clearLegacyModelPrefs(store)
    expect(hasLegacyModelPrefs(store)).toBe(false)
    expect([...store.map.keys()]).toEqual(['corvus.theme'])
  })

  it('has nothing to move without a provider', () => {
    const store = storage({ 'corvus.prefs.model': 'default' })
    expect(readLegacyModelPrefs(store)).toBeNull()
    expect(hasLegacyModelPrefs(store)).toBe(true)
  })
})

describe('model names', () => {
  const provider: ProviderDto = {
    id: 'claude-code',
    label: 'Claude Code',
    available: true,
    detail: '',
    models: [
      { id: 'default', label: 'Default · Opus 5.5', resolved: 'claude-opus-5-5' },
      { id: 'opus', label: 'Opus 5.5', resolved: 'claude-opus-5-5' },
    ],
  }

  it('drops the Default prefix', () => {
    expect(modelDisplayName('Default · Opus 5.5')).toBe('Opus 5.5')
    expect(modelDisplayName('Sonnet 5.5')).toBe('Sonnet 5.5')
  })

  it('names a reported model id, falling back to the id', () => {
    expect(modelNameForId('claude-opus-5-5', [provider])).toBe('Opus 5.5')
    expect(modelNameForId('gpt-x', [provider])).toBe('gpt-x')
  })

  it('names a Claude model the provider no longer lists', () => {
    expect(modelNameForId('claude-sonnet-4-6', [provider])).toBe('Sonnet 4.6')
  })
})

describe('model brands', () => {
  it('maps each provider to whose models it runs', () => {
    expect(providerBrand('claude-code')).toBe('claude')
    expect(providerBrand('codex')).toBe('openai')
    expect(providerBrand('gemini')).toBe('gemini')
    expect(providerBrand('grok')).toBe('grok')
    expect(providerBrand('someone-else')).toBeNull()
  })

  it('finds a reported id through the provider that lists it', () => {
    expect(modelBrandForId('grok-4.7', PROVIDERS)).toBe('grok')
    expect(modelBrandForId('haiku', PROVIDERS)).toBe('claude')
  })

  it('falls back to the id family when no provider lists it', () => {
    expect(modelBrandForId('claude-opus-4-7', [])).toBe('claude')
    expect(modelBrandForId('gpt-5.4', [])).toBe('openai')
    expect(modelBrandForId('o3', [])).toBe('openai')
    expect(modelBrandForId('gemini-2.5-pro', [])).toBe('gemini')
    expect(modelBrandForId('grok-4.5', [])).toBe('grok')
    expect(modelBrandForId('mystery', [])).toBeNull()
  })
})
