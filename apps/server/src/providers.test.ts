import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TEST_MCP } from '@corvus/provider-testing/fake'
import { describe, expect, it } from 'vitest'
import { defaultMcpLaunch, listProviders } from './providers.ts'

describe('providers', () => {
  it('builds defaultMcpLaunch pointing at the real cli.ts with CORVUS_DATA_DIR', () => {
    const launch = defaultMcpLaunch('/tmp/corvus-data')
    expect(launch.command).toBe(process.execPath)
    expect(launch.args).toHaveLength(2)
    expect(isAbsolute(launch.args[0] ?? '')).toBe(true)
    expect(launch.args[0]).toBe(fileURLToPath(new URL('./cli.ts', import.meta.url)))
    expect(existsSync(launch.args[0] ?? '')).toBe(true)
    expect(launch.args[1]).toBe('mcp')
    expect(launch.env).toEqual({ CORVUS_DATA_DIR: '/tmp/corvus-data' })
  })

  it('listProviders returns all four harness providers in order', () => {
    const providers = listProviders({ mcp: TEST_MCP, workDir: '/tmp/work' })
    expect(providers.map((p) => p.id)).toEqual(['claude-code', 'codex', 'gemini', 'grok'])
  })
})
