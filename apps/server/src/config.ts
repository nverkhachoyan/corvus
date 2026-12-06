import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

export const DEFAULT_GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts'

export type Config = {
  dataDir: string
  port: number
  geminiApiKey: string | null
  geminiTtsModel: string
  ffmpegBin: string
  ffprobeBin: string
}

/** A TCP port from text, or null unless it is a whole number from 1 to 65535. */
export function parsePort(value: string): number | null {
  const port = Number(value)
  return value.trim() !== '' && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null
}

function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

/**
 * Loads `.env` from the working directory when present, without overriding variables
 * that are already set in `process.env`.
 */
export function loadDotEnv(envPath = resolve('.env')): void {
  if (!existsSync(envPath)) return
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(envPath)
  }
}

export function loadConfig(env?: NodeJS.ProcessEnv): Config {
  if (env === undefined) {
    loadDotEnv()
    env = process.env
  }
  const port = parsePort(env.CORVUS_PORT ?? '4321')
  if (port === null) {
    throw new Error(`CORVUS_PORT must be a port from 1 to 65535, got ${env.CORVUS_PORT}`)
  }
  return {
    dataDir: resolve(env.CORVUS_DATA_DIR ?? 'data'),
    port,
    geminiApiKey: nonEmpty(env.GEMINI_API_KEY) ?? nonEmpty(env.GOOGLE_API_KEY),
    geminiTtsModel: nonEmpty(env.CORVUS_GEMINI_TTS_MODEL) ?? DEFAULT_GEMINI_TTS_MODEL,
    ffmpegBin: nonEmpty(env.CORVUS_FFMPEG_BIN) ?? 'ffmpeg',
    ffprobeBin: nonEmpty(env.CORVUS_FFPROBE_BIN) ?? 'ffprobe',
  }
}
