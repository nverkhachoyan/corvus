import { resolve } from 'node:path'

export type Config = {
  dataDir: string
  port: number
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.CORVUS_PORT ?? 4321)
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`CORVUS_PORT must be a positive integer, got ${env.CORVUS_PORT}`)
  }
  return {
    dataDir: resolve(env.CORVUS_DATA_DIR ?? 'data'),
    port,
  }
}
