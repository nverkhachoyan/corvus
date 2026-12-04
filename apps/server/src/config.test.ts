import { describe, expect, it } from 'vitest'
import { loadConfig, parsePort } from './config.ts'

describe('loadConfig', () => {
  it('uses defaults', () => {
    const config = loadConfig({})
    expect(config.port).toBe(4321)
    expect(config.dataDir.endsWith('/data')).toBe(true)
  })

  it('rejects a bad port', () => {
    expect(() => loadConfig({ CORVUS_PORT: 'abc' })).toThrow(/CORVUS_PORT/)
    expect(() => loadConfig({ CORVUS_PORT: '70000' })).toThrow(/1 to 65535/)
    expect(() => loadConfig({ CORVUS_PORT: '0' })).toThrow(/CORVUS_PORT/)
    expect(() => loadConfig({ CORVUS_PORT: '' })).toThrow(/CORVUS_PORT/)
  })
})

describe('parsePort', () => {
  it('accepts 1-65535 only', () => {
    expect(parsePort('1')).toBe(1)
    expect(parsePort('65535')).toBe(65535)
    expect(parsePort('65536')).toBeNull()
    expect(parsePort('99999')).toBeNull()
    expect(parsePort('4.5')).toBeNull()
    expect(parsePort('-1')).toBeNull()
  })
})
