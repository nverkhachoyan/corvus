import { resolve } from 'node:path'

export type Config = {
  dataDir: string
  port: number
}

/** A TCP port from text, or null unless it is a whole number from 1 to 65535. */
export function parsePort(value: string): number | null {
  const port = Number(value)
  return value.trim() !== '' && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = parsePort(env.CORVUS_PORT ?? '4321')
  if (port === null) {
    throw new Error(`CORVUS_PORT must be a port from 1 to 65535, got ${env.CORVUS_PORT}`)
  }
  return {
    dataDir: resolve(env.CORVUS_DATA_DIR ?? 'data'),
    port,
  }
}
