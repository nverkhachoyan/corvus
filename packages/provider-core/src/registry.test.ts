import { describe, expect, it, vi } from 'vitest'
import { pickProvider } from './registry.ts'
import type { ChatProvider, Detection } from './types.ts'

function makeProvider(id: string, label: string, detection: Detection): ChatProvider {
  return {
    id,
    label,
    listModels: async () => [],
    detect: vi.fn(async () => detection),
    async *turn() {
      yield { type: 'done', status: 'completed' }
    },
  }
}

describe('pickProvider', () => {
  it('picks the first available provider when no preference is given', async () => {
    const a = makeProvider('a', 'Provider A', { available: false, detail: 'missing a' })
    const b = makeProvider('b', 'Provider B', { available: true, detail: '1.0' })
    const c = makeProvider('c', 'Provider C', { available: true, detail: '2.0' })

    const picked = await pickProvider([a, b, c], undefined, {})
    expect(picked).toBe(b)
    expect(a.detect).toHaveBeenCalledTimes(1)
    expect(b.detect).toHaveBeenCalledTimes(1)
    expect(c.detect).not.toHaveBeenCalled()
  })

  it('prefers explicit preferredId over CORVUS_PROVIDER env', async () => {
    const a = makeProvider('a', 'Provider A', { available: true, detail: '1.0' })
    const b = makeProvider('b', 'Provider B', { available: true, detail: '2.0' })

    expect(await pickProvider([a, b], 'a', { CORVUS_PROVIDER: 'b' })).toBe(a)
    expect(await pickProvider([a, b], undefined, { CORVUS_PROVIDER: ' b ' })).toBe(b)
  })

  it('ignores blank CORVUS_PROVIDER env and falls back to detection order', async () => {
    const a = makeProvider('a', 'Provider A', { available: true, detail: '1.0' })
    expect(await pickProvider([a], undefined, { CORVUS_PROVIDER: '   ' })).toBe(a)
  })

  it('throws on unknown preferred provider with known ids listed', async () => {
    const a = makeProvider('a', 'Provider A', { available: true, detail: '1.0' })
    const b = makeProvider('b', 'Provider B', { available: true, detail: '2.0' })

    await expect(pickProvider([a, b], 'nope', {})).rejects.toThrow(
      "Unknown chat provider 'nope'. Available providers: a, b",
    )
    await expect(pickProvider([], 'nope', {})).rejects.toThrow(
      "Unknown chat provider 'nope'. Available providers: (none)",
    )
  })

  it('throws with detail when the preferred provider is unavailable', async () => {
    const a = makeProvider('a', 'Provider A', { available: false, detail: 'not installed' })

    await expect(pickProvider([a], 'a', {})).rejects.toThrow(
      "Chat provider 'a' (Provider A) is not available: not installed",
    )
  })

  it('throws when no providers are configured', async () => {
    await expect(pickProvider([], undefined, {})).rejects.toThrow(
      'No chat providers are configured',
    )
  })

  it('throws a combined summary when all providers are unavailable', async () => {
    const a = makeProvider('a', 'Provider A', { available: false, detail: 'missing a' })
    const b = makeProvider('b', 'Provider B', { available: false, detail: 'missing b' })

    await expect(pickProvider([a, b], undefined, {})).rejects.toThrow(
      'No chat provider is available:\n- a (Provider A): missing a\n- b (Provider B): missing b',
    )
  })
})
