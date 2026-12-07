import { describe, expect, it } from 'vitest'
import {
  choiceLabel,
  clampChoice,
  type ModelChoice,
  resolveModelChoice,
  shortModelName,
} from './models.ts'
import type { ProviderDto } from './providers.ts'

const claude: ProviderDto = {
  id: 'claude-code',
  label: 'Claude Code',
  available: true,
  detail: '',
  models: [
    { id: 'default', label: 'Default · Opus 5.5', efforts: ['low', 'high'], fastMode: true },
    { id: 'sonnet', label: 'Sonnet 5.5', efforts: ['low'] },
  ],
}

const gemini: ProviderDto = {
  id: 'gemini',
  label: 'Antigravity',
  available: true,
  detail: '',
  models: [
    { id: 'default', label: 'Default' },
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  ],
}

const grokMissing: ProviderDto = {
  id: 'grok',
  label: 'Grok CLI',
  available: false,
  detail: 'not installed',
  models: [],
}

function choice(provider: string, model = 'default', effort = 'default'): ModelChoice {
  return { provider, model, effort, fastMode: false }
}

describe('models', () => {
  const providers = [grokMissing, claude, gemini]

  it('takes the first level that is set and installed', () => {
    const resolved = resolveModelChoice(
      [
        { level: 'chat', choice: choice('gemini', 'gemini-2.5-pro') },
        { level: 'global', choice: choice('claude-code') },
      ],
      providers,
    )
    expect(resolved).toEqual({
      choice: choice('gemini', 'gemini-2.5-pro'),
      level: 'chat',
      skipped: [],
    })
  })

  it('passes over an unavailable provider and records it as skipped', () => {
    const resolved = resolveModelChoice(
      [null, { level: 'global', choice: choice('grok', 'grok-4.7') }],
      providers,
    )
    expect(resolved?.level).toBe('first')
    expect(resolved?.choice).toEqual(choice('claude-code'))
    expect(resolved?.skipped).toEqual([{ level: 'global', choice: choice('grok', 'grok-4.7') }])
  })

  it('returns null when no provider is available', () => {
    expect(resolveModelChoice([], [grokMissing])).toBeNull()
  })

  it('clamps unknown models, unsupported efforts, and blocked fast mode', () => {
    expect(
      clampChoice({ ...choice('claude-code', 'gone', 'max'), fastMode: true }, claude),
    ).toEqual({ ...choice('claude-code'), fastMode: true })
    expect(
      clampChoice({ ...choice('claude-code', 'sonnet', 'high'), fastMode: true }, claude),
    ).toEqual(choice('claude-code', 'sonnet'))
    expect(clampChoice(choice('claude-code', 'default', 'high'), claude).effort).toBe('high')
    expect(
      clampChoice(
        { ...choice('claude-code'), fastMode: true },
        { ...claude, fastModeUnavailable: 'quota' },
      ).fastMode,
    ).toBe(false)
    expect(
      clampChoice(
        { ...choice('claude-code', 'sonnet', 'low'), fastMode: true },
        {
          ...claude,
          models: [],
        },
      ),
    ).toEqual(choice('claude-code'))
  })

  it('formats choice labels and short model names', () => {
    expect(choiceLabel(choice('claude-code'), providers)).toBe('Claude Code · Opus 5.5')
    expect(choiceLabel(choice('gemini'), providers)).toBe('Antigravity')
    expect(choiceLabel(choice('gemini', 'gemini-2.5-pro'), providers)).toBe(
      'Antigravity · Gemini 2.5 Pro',
    )
    expect(choiceLabel(choice('unknown'), providers)).toBe('unknown')
    expect(shortModelName('Default · Opus 5.5')).toBe('Opus 5.5')
    expect(shortModelName('Default · A · B')).toBe('A · B')
    expect(shortModelName('Sonnet 5.5')).toBe('Sonnet 5.5')
  })
})
