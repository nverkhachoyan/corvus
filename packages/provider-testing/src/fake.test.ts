import { collect } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { expectTerminalDone } from './contract.ts'
import { createFakeProvider, TEST_MCP } from './fake.ts'

describe('createFakeProvider', () => {
  it('provides sensible defaults without optional methods unless configured', async () => {
    const provider = createFakeProvider()
    expect(provider.id).toBe('fake')
    expect(provider.label).toBe('Fake')
    expect(await provider.detect()).toEqual({ available: true, detail: 'ready' })
    expect(await provider.listModels()).toEqual([{ id: 'default', label: 'Default' }])
    expect(provider.fastModeUnavailable).toBeUndefined()
    expect(provider.complete).toBeUndefined()

    const events = await collect(provider.turn({ prompt: 'hi', system: 'sys', history: [] }))
    expectTerminalDone(events, 'completed')
    expect(provider.calls).toHaveLength(1)
    expect(provider.calls[0]?.prompt).toBe('hi')
  })

  it('supports scripted turns, fallback turn handler, fastModeUnavailable, and complete', async () => {
    let reason: string | null = 'disabled'
    const provider = createFakeProvider({
      id: 'custom',
      label: 'Custom',
      detect: () => ({ available: false, detail: 'offline' }),
      models: ({ probe } = {}) =>
        probe === false
          ? [{ id: 'default', label: 'Static' }]
          : [{ id: 'default', label: 'Probed' }],
      fastModeUnavailable: () => reason,
      turn: () => [
        { type: 'text', text: 'fallback' },
        { type: 'done', status: 'completed' },
      ],
      complete: async (input) => ({ text: input.text.toUpperCase(), model: 'm1', costUsd: 0.01 }),
    })

    expect(await provider.detect()).toEqual({ available: false, detail: 'offline' })
    expect(await provider.listModels({ probe: false })).toEqual([
      { id: 'default', label: 'Static' },
    ])
    expect(await provider.listModels()).toEqual([{ id: 'default', label: 'Probed' }])
    expect(await provider.fastModeUnavailable?.()).toBe('disabled')
    reason = null
    expect(await provider.fastModeUnavailable?.()).toBeNull()

    provider.scriptedTurns.push(async function* () {
      yield { type: 'text', text: 'scripted' }
      yield { type: 'done', status: 'completed' }
    })

    const first = await collect(provider.turn({ prompt: '1', system: 's', history: [] }))
    const second = await collect(provider.turn({ prompt: '2', system: 's', history: [] }))
    expect(first).toEqual([
      { type: 'text', text: 'scripted' },
      { type: 'done', status: 'completed' },
    ])
    expect(second).toEqual([
      { type: 'text', text: 'fallback' },
      { type: 'done', status: 'completed' },
    ])
    expect(provider.calls.map((c) => c.prompt)).toEqual(['1', '2'])

    const completed = await provider.complete?.({ system: 's', text: 'hello' })
    expect(completed).toEqual({ text: 'HELLO', model: 'm1', costUsd: 0.01 })
    expect(provider.completeCalls).toHaveLength(1)
  })

  it('exports TEST_MCP fixture', () => {
    expect(TEST_MCP.command).toBe('/usr/bin/node')
    expect(TEST_MCP.args.at(-1)).toBe('mcp')
    expect(TEST_MCP.env.CORVUS_DATA_DIR).toBe('/abs/corvus/data')
  })
})
