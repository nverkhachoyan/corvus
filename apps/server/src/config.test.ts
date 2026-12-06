import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempDir } from '@corvus/testing/server'
import { describe, expect, it } from 'vitest'
import { DEFAULT_GEMINI_TTS_MODEL, loadConfig, loadDotEnv, parsePort } from './config.ts'

describe('loadConfig', () => {
  it('uses defaults', () => {
    const config = loadConfig({})
    expect(config.port).toBe(4321)
    expect(config.dataDir.endsWith('/data')).toBe(true)
    expect(config.geminiApiKey).toBeNull()
    expect(config.geminiTtsModel).toBe(DEFAULT_GEMINI_TTS_MODEL)
    expect(config.ffmpegBin).toBe('ffmpeg')
    expect(config.ffprobeBin).toBe('ffprobe')
  })

  it('reads Gemini TTS and ffmpeg overrides with GOOGLE_API_KEY fallback', () => {
    const config = loadConfig({
      GOOGLE_API_KEY: '  google-key  ',
      CORVUS_GEMINI_TTS_MODEL: 'gemini-2.5-pro-preview-tts',
      CORVUS_FFMPEG_BIN: '/opt/bin/ffmpeg',
      CORVUS_FFPROBE_BIN: '/opt/bin/ffprobe',
    })
    expect(config.geminiApiKey).toBe('google-key')
    expect(config.geminiTtsModel).toBe('gemini-2.5-pro-preview-tts')
    expect(config.ffmpegBin).toBe('/opt/bin/ffmpeg')
    expect(config.ffprobeBin).toBe('/opt/bin/ffprobe')

    const preferred = loadConfig({
      GEMINI_API_KEY: 'gemini-key',
      GOOGLE_API_KEY: 'google-key',
    })
    expect(preferred.geminiApiKey).toBe('gemini-key')
  })

  it('rejects a bad port', () => {
    expect(() => loadConfig({ CORVUS_PORT: 'abc' })).toThrow(/CORVUS_PORT/)
    expect(() => loadConfig({ CORVUS_PORT: '70000' })).toThrow(/1 to 65535/)
    expect(() => loadConfig({ CORVUS_PORT: '0' })).toThrow(/CORVUS_PORT/)
    expect(() => loadConfig({ CORVUS_PORT: '' })).toThrow(/CORVUS_PORT/)
  })
})

describe('loadDotEnv', () => {
  it('loads missing keys from a .env file without overriding existing env vars', async () => {
    const dir = await tempDir('corvus-dotenv-')
    const file = join(dir, '.env')
    await writeFile(file, 'CORVUS_TEST_KEY_A=from-file\nCORVUS_TEST_KEY_B=from-file\n')
    process.env.CORVUS_TEST_KEY_A = 'already-set'
    delete process.env.CORVUS_TEST_KEY_B
    try {
      loadDotEnv(file)
      expect(process.env.CORVUS_TEST_KEY_A).toBe('already-set')
      expect(process.env.CORVUS_TEST_KEY_B).toBe('from-file')
    } finally {
      delete process.env.CORVUS_TEST_KEY_A
      delete process.env.CORVUS_TEST_KEY_B
    }
  })

  it('ignores a missing .env path', () => {
    expect(() => loadDotEnv('/nonexistent/corvus/.env')).not.toThrow()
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
