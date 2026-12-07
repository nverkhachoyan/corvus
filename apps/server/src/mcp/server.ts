import type { DatabaseSync } from 'node:sqlite'
import type { Readable, Writable } from 'node:stream'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { ToolContext } from '../agent/tools.ts'
import { corvusTools, createToolContext } from '../agent/tools.ts'
import { listSources } from '../registry.ts'
import type { Watcher } from '../watch/watcher.ts'
import { watchSource } from '../watch/watcher.ts'

export type RunMcpStdioOptions = {
  /** The notebook whose sources the tools see. */
  notebookId: string
  signal?: AbortSignal
  origin?: ToolContext['origin']
  /** When true, expose only read-only tools (used by headless script generation). */
  readOnly?: boolean
  stdin?: Readable
  stdout?: Writable
}

export function createMcpServer(ctx: ToolContext, opts?: { readOnly?: boolean }): McpServer {
  const server = new McpServer({
    name: 'corvus',
    version: '0.1.0',
  })

  for (const tool of corvusTools) {
    if (opts?.readOnly && tool.readOnly === false) continue
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.input,
        annotations: {
          readOnlyHint: tool.readOnly !== false,
          destructiveHint: false,
          idempotentHint: tool.readOnly !== false,
          openWorldHint: false,
        },
      },
      async (args) => {
        try {
          const text = await tool.run(ctx, args)
          return { content: [{ type: 'text', text }] }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return {
            content: [{ type: 'text', text: message }],
            isError: true,
          }
        }
      },
    )
  }

  return server
}

export async function runMcpStdio(db: DatabaseSync, opts: RunMcpStdioOptions): Promise<void> {
  const ctx = createToolContext(db, opts.notebookId, opts.origin)
  const watchers: Watcher[] = []
  const server = createMcpServer(ctx, { readOnly: opts.readOnly })
  const stdin = opts?.stdin ?? process.stdin
  const stdout = opts?.stdout ?? process.stdout

  let doneResolve: (() => void) | undefined
  const done = new Promise<void>((resolve) => {
    doneResolve = resolve
  })

  let closing = false
  const shutdown = (): void => {
    if (closing) {
      return
    }
    closing = true
    void server
      .close()
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        console.error(`[corvus] mcp close error: ${msg}`)
      })
      .finally(() => {
        doneResolve?.()
      })
  }

  const onStdinEnd = (): void => {
    shutdown()
  }
  const onAbort = (): void => {
    shutdown()
  }

  try {
    // watchSource runs a catch-up indexSource before resolving and keeps the index live.
    for (const record of listSources(db, opts.notebookId)) {
      try {
        const source = await ctx.loadSource(record.id)
        const watcher = await watchSource(db, source, {
          onEvent: (event) => {
            if (event.type === 'error') {
              const loc = event.path ? `:${event.path}` : ''
              console.error(`[corvus] watch error (${record.id}${loc}): ${event.error.message}`)
            }
          },
        })
        watchers.push(watcher)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        console.error(`[corvus] failed to index/watch source ${record.id}: ${msg}`)
      }
    }

    const transport = new StdioServerTransport(stdin, stdout)
    server.server.onclose = () => {
      doneResolve?.()
    }
    server.server.onerror = (err: Error) => {
      console.error(`[corvus] mcp error: ${err.message}`)
    }

    stdin.once('end', onStdinEnd)
    stdin.once('close', onStdinEnd)
    if (opts?.signal) {
      if (opts.signal.aborted) {
        shutdown()
      } else {
        opts.signal.addEventListener('abort', onAbort, { once: true })
      }
    }

    await server.connect(transport)

    if (stdin.readableEnded || opts?.signal?.aborted) {
      shutdown()
    }

    await done
  } finally {
    stdin.off('end', onStdinEnd)
    stdin.off('close', onStdinEnd)
    opts?.signal?.removeEventListener('abort', onAbort)
    if (server.isConnected()) {
      await server.close().catch(() => {})
    }
    await Promise.all(watchers.map((w) => w.close()))
  }
}
