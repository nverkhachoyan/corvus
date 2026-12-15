import type { DatabaseSync } from 'node:sqlite'
import { parseArgs } from 'node:util'
import { loadConfig, parsePort } from '../config.ts'
import { runServe } from '../http/serve.ts'
import { knownTimeZone } from '../learner-time.ts'
import { runMcpStdio } from '../mcp/server.ts'
import { type CliIo, errorMessage, type NotebookResolver } from './args.ts'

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
  try {
    await runServe(db, {
      dataDir,
      host,
      port,
      web: parsed.values.web !== false,
      config,
      signal: io.signal,
      log: io.out,
    })
    return 0
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
}

export async function runMcp(
  args: string[],
  db: DatabaseSync,
  io: CliIo,
  notebook: NotebookResolver,
): Promise<number> {
  if (args.length > 0) {
    io.err('Usage: corvus mcp')
    return 2
  }
  // Set per turn by Corvus's chat turn so tools and saved artifacts inherit the turn's context.
  const notebookId = notebook(process.env.CORVUS_NOTEBOOK_ID)
  if (!notebookId) return 1
  try {
    const origin = {
      threadId: process.env.CORVUS_THREAD_ID || null,
      model: process.env.CORVUS_MODEL || null,
      viewer: process.env.CORVUS_VIEWER === 'web' ? ('web' as const) : null,
      turnStartedAt: process.env.CORVUS_TURN_STARTED_AT || null,
      timeZone: knownTimeZone(process.env.CORVUS_TIME_ZONE),
    }
    await runMcpStdio(db, {
      notebookId,
      signal: io.signal,
      origin,
      readOnly: process.env.CORVUS_MCP_READONLY === '1',
    })
  } catch (err) {
    io.err(errorMessage(err))
    return 1
  }
  return 0
}
