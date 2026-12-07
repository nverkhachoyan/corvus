import { describe, expect, it } from 'vitest'
import {
  clearLegacyModelPrefs,
  hasLegacyModelPrefs,
  readLegacyModelPrefs,
} from './legacyModelPrefs.ts'

describe('legacy model prefs', () => {
  function storage(entries: Record<string, string>) {
    const map = new Map(Object.entries(entries))
    return {
      map,
      getItem: (key: string) => map.get(key) ?? null,
      removeItem: (key: string) => void map.delete(key),
    }
  }

  it('reads legacy browser prefs and clears only pref keys', () => {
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
