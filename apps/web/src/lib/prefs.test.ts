import type { ProviderDto } from '@corvus/shared'
import { describe, expect, it } from 'vitest'
import { resolvePrefsForProvider, resolveProvider } from './prefs.ts'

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

describe('resolvePrefsForProvider', () => {
  it('clamps incompatible model, effort, and fastMode when switching providers', () => {
    const grok = PROVIDERS[2] ?? null
    const resolved = resolvePrefsForProvider(
      { provider: 'claude-code', model: 'haiku', effort: 'max', fastMode: true },
      grok,
    )
    expect(resolved).toEqual({
      provider: 'grok',
      model: 'default',
      effort: 'default',
      fastMode: false,
    })
  })

  it('preserves compatible model, effort, and fastMode', () => {
    const claude = PROVIDERS[0] ?? null
    const resolved = resolvePrefsForProvider(
      { provider: 'claude-code', model: 'default', effort: 'high', fastMode: true },
      claude,
    )
    expect(resolved).toEqual({
      provider: 'claude-code',
      model: 'default',
      effort: 'high',
      fastMode: true,
    })
  })
})
