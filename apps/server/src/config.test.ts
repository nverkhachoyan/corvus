import { describe, expect, it } from 'vitest'
import { loadConfig } from './config.ts'

describe('loadConfig', () => {
  it('uses defaults', () => {
    const config = loadConfig({})
    expect(config.port).toBe(4321)
    expect(config.dataDir.endsWith('/data')).toBe(true)
  })

  it('rejects a bad port', () => {
    expect(() => loadConfig({ CORVUS_PORT: 'abc' })).toThrow(/CORVUS_PORT/)
  })
})
