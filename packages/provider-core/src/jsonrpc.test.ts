import { describe, expect, it } from 'vitest'
import { createJsonRpcClient, JsonRpcError } from './jsonrpc.ts'

function spawnNodeRpc(
  script: string,
  opts?: {
    onNotification?: (method: string, params: unknown) => void
    onServerRequest?: (method: string, params: unknown) => Promise<unknown> | unknown
  },
) {
  return createJsonRpcClient({
    bin: process.execPath,
    args: ['-e', script],
    cwd: process.cwd(),
    onNotification: opts?.onNotification,
    onServerRequest: opts?.onServerRequest,
  })
}

describe('createJsonRpcClient', () => {
  it('sends requests and notifications, handles framing/malformed lines, and resolves matching responses', async () => {
    const script = `
      const seen = [];
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\\n')) !== -1) {
          const msg = JSON.parse(buf.slice(0, idx));
          buf = buf.slice(idx + 1);
          seen.push(msg);
          if (seen.length === 4) {
            process.stdout.write('not-json\\n123\\n');
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', method: 'tick', params: { n: 1 } }) + '\\n');
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: '2', result: { seen } }) + '\\n');
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'pong' }));
            process.stdout.end();
            process.exit(0);
          }
        }
      });
    `

    const notifications: { method: string; params: unknown }[] = []
    const client = spawnNodeRpc(script, {
      onNotification: (method, params) => notifications.push({ method, params }),
    })

    const req1 = client.request('ping')
    const req2 = client.request('echo', { value: 42 })
    client.notify('ready')
    client.notify('log', { msg: 'hi' })

    expect(await req2).toEqual({
      seen: [
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { jsonrpc: '2.0', id: 2, method: 'echo', params: { value: 42 } },
        { jsonrpc: '2.0', method: 'ready' },
        { jsonrpc: '2.0', method: 'log', params: { msg: 'hi' } },
      ],
    })
    expect(await req1).toBe('pong')
    expect(notifications).toEqual([{ method: 'tick', params: { n: 1 } }])
    await client.close()
  })

  it('resolves a reply that is read after the process has already exited', async () => {
    // The child exits before its reply reaches stdout: a grandchild holding the same pipe writes it.
    const script = `
      const { spawn } = require('node:child_process');
      process.stdin.once('data', () => {
        const reply = JSON.stringify({ jsonrpc: '2.0', id: 1, result: 'late' });
        spawn(process.execPath, ['-e', 'process.stdout.write(' + JSON.stringify(reply + '\\n') + ')'], {
          stdio: ['ignore', 'inherit', 'ignore'],
        });
        process.exit(0);
      });
    `
    const client = spawnNodeRpc(script)
    expect(await client.request('ping')).toBe('late')
    expect((await client.waitForExit()).code).toBe(0)
    await client.close()
  })

  it('rejects requests with JsonRpcError on RPC error responses', async () => {
    const script = `
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\\n')) !== -1) {
          const msg = JSON.parse(buf.slice(0, idx));
          buf = buf.slice(idx + 1);
          if (msg.method === 'fail-full') {
            process.stdout.write(JSON.stringify({
              jsonrpc: '2.0',
              id: msg.id,
              error: { code: -32602, message: 'bad params', data: { field: 'x' } },
            }) + '\\n');
          } else {
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: {} }) + '\\n');
            process.exit(0);
          }
        }
      });
    `

    const client = spawnNodeRpc(script)
    const req1 = client.request('fail-full')
    const req2 = client.request('fail-default')

    await expect(req1).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof JsonRpcError &&
        err.name === 'JsonRpcError' &&
        err.code === -32602 &&
        err.message === 'bad params' &&
        JSON.stringify(err.data) === '{"field":"x"}'
      )
    })

    await expect(req2).rejects.toSatisfy((err: unknown) => {
      return err instanceof JsonRpcError && err.code === -32000 && err.message === 'JSON-RPC error'
    })

    await client.close()
  })

  it('replies to server-to-client requests with result, JsonRpcError, generic Error, or -32601', async () => {
    const collectScript = (requests: Record<string, unknown>[]) => `
      const replies = [];
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\\n')) !== -1) {
          const msg = JSON.parse(buf.slice(0, idx));
          buf = buf.slice(idx + 1);
          if (msg.method === 'run') {
            for (const req of ${JSON.stringify(requests)}) {
              process.stdout.write(JSON.stringify(req) + '\\n');
            }
          } else {
            replies.push(msg);
            if (replies.length === ${requests.length}) {
              process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 1, result: replies }) + '\\n');
              process.exit(0);
            }
          }
        }
      });
    `

    const noHandlerClient = spawnNodeRpc(
      collectScript([{ jsonrpc: '2.0', id: 7, method: 'fs/read' }]),
    )
    expect(await noHandlerClient.request('run')).toEqual([
      {
        jsonrpc: '2.0',
        id: 7,
        error: { code: -32601, message: 'Method not supported: fs/read' },
      },
    ])
    await noHandlerClient.close()

    const handledClient = spawnNodeRpc(
      collectScript([
        { jsonrpc: '2.0', id: 'a', method: 'ok' },
        { jsonrpc: '2.0', id: 'b', method: 'empty' },
        { jsonrpc: '2.0', id: 'c', method: 'rpcErr' },
        { jsonrpc: '2.0', id: 'd', method: 'genericErr' },
      ]),
      {
        onServerRequest: async (method) => {
          if (method === 'ok') return { allow: true }
          if (method === 'empty') return undefined
          if (method === 'rpcErr') throw new JsonRpcError(-32601, 'denied', { why: 'sandbox' })
          throw new Error('unexpected boom')
        },
      },
    )
    expect(await handledClient.request('run')).toEqual([
      { jsonrpc: '2.0', id: 'a', result: { allow: true } },
      { jsonrpc: '2.0', id: 'b', result: {} },
      {
        jsonrpc: '2.0',
        id: 'c',
        error: { code: -32601, message: 'denied', data: { why: 'sandbox' } },
      },
      { jsonrpc: '2.0', id: 'd', error: { code: -32000, message: 'unexpected boom' } },
    ])
    await handledClient.close()
  })

  it('rejects timed-out requests, rejects pending requests on exit with stderr tail, and handles spawn errors', async () => {
    const script = `
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\\n')) !== -1) {
          const msg = JSON.parse(buf.slice(0, idx));
          buf = buf.slice(idx + 1);
          if (msg.method === 'crash') {
            process.stderr.write('fatal stderr line\\n', () => process.exit(1));
          }
        }
      });
    `

    const client = spawnNodeRpc(script)
    await expect(client.request('slow', undefined, 25)).rejects.toThrow('slow timed out after 25ms')

    const crashing = client.request('crash')
    await expect(crashing).rejects.toThrow(
      'crash failed: process exited with code 1 (fatal stderr line)',
    )
    expect(await client.waitForExit()).toEqual({ code: 1, signal: null, error: null })
    expect(client.stderrTail()).toBe('fatal stderr line')
    await expect(client.request('after-exit')).rejects.toThrow(
      'after-exit failed: process already exited',
    )
    await client.close()

    const badClient = createJsonRpcClient({
      bin: 'definitely-not-a-real-corvus-bin-xyz',
      args: [],
      cwd: process.cwd(),
    })
    const pending = badClient.request('init')
    await expect(pending).rejects.toThrow(/init failed:.*ENOENT/)
    const exitInfo = await badClient.waitForExit()
    expect(exitInfo.error).toBeInstanceOf(Error)
    await badClient.close()
  })

  it('terminates a running subprocess cleanly on close', async () => {
    const client = spawnNodeRpc('setInterval(() => {}, 1000)')
    await client.close()
    const exit = await client.waitForExit()
    expect(exit.signal === 'SIGTERM' || exit.code !== null).toBe(true)
  })
})
