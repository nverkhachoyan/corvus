import type { DatabaseSync } from 'node:sqlite'
import { knownTimeZone } from '../learner-time.ts'
import { runMcpStdio } from '../mcp/server.ts'
import { type CliIo, errorMessage, type NotebookResolver } from './args.ts'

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
