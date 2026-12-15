import type { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { loadConfig, parsePort } from '../config.ts'
import { runServe } from '../http/serve.ts'
import { type CliIo, errorMessage } from './args.ts'
import { guardCrashes } from './crash-guard.ts'

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || host === '127.0.0.1' || host.startsWith('127.')
}

export async function runServeCommand(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
): Promise<number> {
  let parsed: ReturnType<
    typeof parseArgs<{
      options: {
        port: { type: 'string' }
        host: { type: 'string' }
        web: { type: 'boolean'; default: true }
      }
      allowPositionals: true
      allowNegative: true
    }>
  >
  try {
    parsed = parseArgs({
      args,
      options: {
        port: { type: 'string' },
        host: { type: 'string' },
        web: { type: 'boolean', default: true },
      },
      allowPositionals: true,
      allowNegative: true,
    })
  } catch (err) {
    io.err(errorMessage(err))
    return 2
  }

  if (parsed.positionals.length > 0) {
    io.err('Usage: corvus serve [--port <n>] [--host <h>] [--no-web]')
    return 2
  }

  const config = loadConfig()
  let port = config.port
  if (parsed.values.port !== undefined) {
    const parsedPort = parsePort(parsed.values.port)
    if (parsedPort === null) {
      io.err(`Port must be from 1 to 65535, got ${parsed.values.port}`)
      return 2
    }
    port = parsedPort
  }

  const host = parsed.values.host ?? '127.0.0.1'
  if (!isLoopback(host)) {
    io.err(`Warning: binding to non-loopback host "${host}" without authentication`)
  }

  const dataDir = io.dataDir ?? config.dataDir
  const stop = new AbortController()
  const onAbort = () => stop.abort()
  if (io.signal?.aborted) stop.abort()
  io.signal?.addEventListener('abort', onAbort, { once: true })
  let crashed = false
  const unguard = io.crashes
    ? guardCrashes(io.crashes, {
        log: io.err,
        stop: () => {
          crashed = true
          stop.abort()
        },
      })
    : undefined
  try {
    await runServe(db, {
      dataDir,
      host,
      port,
      web: parsed.values.web !== false,
      config,
      signal: stop.signal,
      log: io.out,
    })
    return crashed ? 1 : 0
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  } finally {
    unguard?.()
    io.signal?.removeEventListener('abort', onAbort)
  }
}
