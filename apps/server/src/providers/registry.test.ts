import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pickProvider } from '@corvus/provider-core/registry'
import { createFakeProvider, TEST_MCP } from '@corvus/provider-testing/fake'
import { describe, expect, it } from 'vitest'
import { defaultMcpLaunch, listProviders } from './registry.ts'

describe('provider registry', () => {
  it('builds defaultMcpLaunch pointing at the real cli.ts with CORVUS_DATA_DIR', () => {
    const launch = defaultMcpLaunch('/tmp/corvus-data')
    expect(launch.command).toBe(process.execPath)
    expect(launch.args).toHaveLength(2)
    expect(isAbsolute(launch.args[0] ?? '')).toBe(true)
    expect(launch.args[0]).toBe(fileURLToPath(new URL('../cli.ts', import.meta.url)))
    expect(existsSync(launch.args[0] ?? '')).toBe(true)
    expect(launch.args[1]).toBe('mcp')
    expect(launch.env).toEqual({ CORVUS_DATA_DIR: '/tmp/corvus-data' })
  })

  it('listProviders returns all four harness providers in order', () => {
    const providers = listProviders({ mcp: TEST_MCP, workDir: '/tmp/work' })
    expect(providers.map((p) => p.id)).toEqual(['claude-code', 'codex', 'gemini', 'grok'])
  })

  it('pickProvider selects preferred, CORVUS_PROVIDER env, or first available and reports details on failure', async () => {
    const unavailableA = createFakeProvider({
      id: 'a',
      label: 'Provider A',
      detect: { available: false, detail: 'missing a' },
    })
    const availableB = createFakeProvider({
      id: 'b',
      label: 'Provider B',
      detect: { available: true, detail: 'v1.0' },
    })
    const availableD = createFakeProvider({
      id: 'd',
      label: 'Provider D',
      detect: { available: true, detail: 'v2.0' },
    })
    const unavailableC = createFakeProvider({
      id: 'c',
      label: 'Provider C',
      detect: { available: false, detail: 'missing c' },
    })

    expect(await pickProvider([unavailableA, availableB], undefined, {})).toBe(availableB)
    expect(await pickProvider([unavailableA, availableB], 'b', {})).toBe(availableB)
    expect(await pickProvider([availableB, availableD], undefined, { CORVUS_PROVIDER: 'd' })).toBe(
      availableD,
    )
    expect(await pickProvider([availableB, availableD], 'b', { CORVUS_PROVIDER: 'd' })).toBe(
      availableB,
    )

    await expect(pickProvider([unavailableA, availableB], 'unknown', {})).rejects.toThrow(
      /Unknown chat provider 'unknown'/,
    )
    await expect(pickProvider([unavailableA, availableB], 'a', {})).rejects.toThrow(/missing a/)
    await expect(pickProvider([unavailableA, unavailableC], undefined, {})).rejects.toThrow(
      /missing a[\s\S]*missing c/,
    )
  })
})
