import type { ProviderDto } from '@corvus/shared/providers'
import { describe, expect, it } from 'vitest'
import { fallbackNote, shownChoice } from './settings.logic.ts'

const PROVIDERS: ProviderDto[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    available: true,
    detail: '',
    models: [
      { id: 'default', label: 'Default · Opus 5.5' },
      { id: 'sonnet', label: 'Sonnet 5.5' },
    ],
  },
  { id: 'grok', label: 'Grok CLI', available: false, detail: '', models: [] },
]

const claude = { provider: 'claude-code', model: 'default', effort: 'default', fastMode: false }
const grok = { provider: 'grok', model: 'grok-4.7', effort: 'default', fastMode: false }

describe('settings logic', () => {
  it('says which saved default was passed over and what is used instead', () => {
    expect(
      fallbackNote(
        { choice: claude, level: 'first', skipped: [{ level: 'global', choice: grok }] },
        PROVIDERS,
      ),
    ).toBe("Grok CLI isn't installed · using Claude Code · Opus 5.5")
    expect(fallbackNote({ choice: claude, level: 'global', skipped: [] }, PROVIDERS)).toBeNull()
    expect(fallbackNote(null, PROVIDERS)).toBeNull()
  })

  it('shows the saved choice while installed, else the fallback', () => {
    const sonnet = { ...claude, model: 'sonnet' }
    expect(shownChoice(sonnet, claude, PROVIDERS)).toEqual(sonnet)
    expect(shownChoice({ ...claude, model: 'gone' }, null, PROVIDERS)).toEqual(claude)
    expect(shownChoice(grok, claude, PROVIDERS)).toEqual(claude)
    expect(shownChoice(null, claude, PROVIDERS)).toEqual(claude)
  })
})
